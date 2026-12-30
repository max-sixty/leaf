/* What stands beside the room: the line over it, who is in hand, and the column that says
 * what is wrong, what came in, what each guest asked for, and one guest or table up close. */
import { itemMarks } from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  PLATES,
  SHOWS,
  LANGS,
  capital,
  common,
  count,
  daysBetween,
  list,
  longDay,
  shortDay,
  tableName,
  share,
} from "./plan.js";
import { already, matching, placeOf, ruleWords, sitting, subjects } from "./reading.js";
import { fromChair, inHand } from "./room.js";

export const press = (h, cls = "") => h.button.class(cls).attr("type", "button");
const VIEWS = [
  ["room", "Room"],
  ["kitchen", "Kitchen"],
  ["cards", "Place cards", "Cards"],
  ["door", "At the door", "Door"],
  ["letters", "Letters"],
];

/** Where things stand, in one line that is always so. */
export function standing({ reading, where, issues }) {
  const loose = reading.guests.length - where.size;
  const wrong = new Set(
    issues
      .filter(({ weight, table }) => table && weight >= SHOWS)
      .map(({ table }) => table),
  ).size;
  const small = issues.filter(({ weight }) => weight < SHOWS).length;
  if (!loose && !wrong)
    return small
      ? `Everybody has a chair, ${count(small, "small wish isn’t", "small wishes aren’t")} met`
      : "Everybody has a chair, and every wish is met";
  const parts = [
    loose ? `${count(loose, "guest")} without a chair` : "Everybody has a chair",
    wrong ? `${count(wrong, "table")} not right` : "no table wrong",
  ];
  return capital(parts.join(", "));
}

export function bar(h, Msg, { model, scene, enter }) {
  const { reading } = scene;
  const { wedding, read } = reading.value;
  const left = daysBetween(read, wedding.on);
  const waiting = reading.guests.filter(({ silent }) => silent).length;
  const sought = model.finding.trim();
  const matches = matching(reading, model.finding);
  return h.header
    .key("bar")
    .class("bar")
    .children(
      h.div
        .key("title")
        .class("title")
        .children(
          h.h1.children(standing(scene)),
          h.p.children(
            reading.guests
              .filter(({ party }) => party === "couple")
              .flatMap(({ id, call, side }, k) => [
                k ? " and " : null,
                h.span.key(id).class(side).children(call),
              ]),
            `, ${longDay(wedding.on)}. ${reading.guests.length} at dinner${waiting ? ` if the last ${count(waiting, "one").split(" ")[0]} say${waiting > 1 ? "" : "s"} yes` : ""}, ${left} days to go.`,
          ),
        ),
      h.nav
        .key("views")
        .class("views")
        .attr("aria-label", "Views")
        .children(
          VIEWS.map(([id, words, short]) =>
            press(h, "view")
              .key(id)
              .attr("aria-pressed", String(model.view === id))
              .on("click", Msg.Viewed({ view: id }))
              .children(model.narrow ? (short ?? words) : words),
          ),
        ),
      h.div
        .key("find")
        .class("find")
        .children(
          h.input
            .key("name")
            .onMount(enter({ field: "find" }))
            .attrs({
              type: "search",
              name: "find-guest",
              "aria-label": "Find somebody",
              placeholder: "Find somebody",
              autocomplete: "off",
              spellcheck: "false",
            })
            .value(model.finding)
            .on("input", ({ value }) => Msg.Finding({ value })),
          sought
            ? h.ul
                .key("matches")
                .class("matches")
                .children(
                  matches.length
                    ? matches.map((guest) =>
                        h.li.key(guest.id).children(
                          press(h)
                            .on("click", Msg.Found({ guest: guest.id }))
                            .children(
                              h.b.children(guest.name),
                              h.span.children(
                                guest.gone
                                  ? "isn’t coming"
                                  : (placeOf(reading, guest.id) ?? "no chair yet"),
                              ),
                            ),
                        ),
                      )
                    : h.li.key("none").class("none").children("Nobody by that name"),
                )
            : null,
        ),
    );
}

const whyLines = (h, whys, most = 4) =>
  h.ul.class("whys").children(
    whys.slice(0, most).map((why, k) =>
      h.li
        .key(String(k))
        .class(why.bad ? "bad" : why.good ? "good" : "")
        .children(
          why.mends
            ? h.s.attr("aria-label", `No longer: ${why.says}`).children(why.says)
            : why.says,
          why.quote ? h.q.children(why.quote) : null,
        ),
    ),
  );

/** Under the pointer or at the foot of the room: who is in hand, and how they would find
 *  the chair they are over; otherwise what the last change did. */
export function handBar(h, Msg, { model, scene, whys }) {
  const { carry, offer, reading } = scene;
  // A change taken back elsewhere, as by Undo, is no longer the last.
  const stands = ({ verb, unit, did, said }) => {
    const state = h.props.state?.[verb];
    return (unit ? state?.units?.[unit] : state)?.detail?.did === (said ?? did);
  };
  const last =
    (model.last && stands(model.last) && model.last) ||
    (h.props.state?.arrange?.undoable && reading.arranged
      ? { verb: "arrange", did: reading.arranged.did }
      : null);
  if (!carry)
    return h.p
      .key("did")
      .class("did")
      .children(
        last
          ? [
              h.span.key("words").children(`${last.did}.`),
              press(h, "link")
                .key("back")
                .class("link back")
                .on(
                  "click",
                  Msg.TookBack({
                    verb: last.verb,
                    ...(last.unit && { unit: last.unit }),
                  }),
                )
                .children("Put back"),
            ]
          : null,
        press(h, "link")
          .key("add")
          .class("link add")
          .on("click", Msg.AddedTable())
          .children("Add a table"),
      );
  const names = carry.who.map((id) => reading.byId.get(id).call);
  const table =
    carry.over && carry.over !== "door"
      ? capital(tableName(reading.out.tables.get(carry.over.split(".")[0])))
      : carry.over
        ? "By the door, for now"
        : null;
  const lines = offer ? whys(reading, carry.who, offer) : [];
  const said = [
    h.p
      .key("who")
      .class("who")
      .children(h.b.children(list(names)), table ? h.span.children(table) : null),
    lines.length ? whyLines(h, lines) : null,
  ];
  const tag = h.div
    .key("hand")
    .class("in-hand")
    .attr("aria-hidden", "true")
    .children(
      inHand(
        h,
        carry.who.map((id) => reading.byId.get(id)),
      ),
      h.div.class("tag").children(said),
    );
  if (carry.hand) return tag;
  const line = [table, ...lines.map((why) => why.says)].filter(Boolean).join(". ");
  // Picked up by a press: the words hang at the pointer while it is on the room, and
  // stand in one line under it for a key or a press elsewhere. Neither moves the list.
  return h.div
    .key("carry")
    .class(model.narrow ? "carry" : "carry line")
    .children(
      model.narrow ? null : tag,
      h.p
        .key("line")
        .class("said")
        .attr("aria-live", "polite")
        .children(h.b.children(list(names)), line ? ` ${line}` : ""),
      model.narrow ? carryDoes(h, Msg, scene) : null,
    );
}
const carryDoes = (h, Msg, { carry, offer, reading }) =>
  h.div
    .key("carrying")
    .class("does")
    .children(
      press(h, "do")
        .key("put")
        .attr("disabled", offer?.put ? undefined : "")
        .on("click", Msg.Dropped())
        .children("Put down"),
      where(reading, carry.who)
        ? press(h, "link")
            .key("off")
            .on("click", Msg.Unseated({ who: carry.who }))
            .children("No chair for now")
        : null,
      press(h, "link").key("cancel").on("click", Msg.LetGo()).children("Cancel"),
    );
const where = (reading, who) => who.some((id) => reading.where.get(id));

export function side(h, Msg, context) {
  const { scene } = context;
  const { picked } = scene;
  const direct = directDatumsOf(scene);
  return h.aside
    .key("side")
    .class("side")
    .attr("aria-label", "Beside the room")
    .children(
      picked?.gone
        ? goneCard(h, Msg, context)
        : picked?.guest
          ? guestCard(h, Msg, context)
          : picked?.table
            ? tableCard(h, Msg, context)
            : notes(h, Msg, { ...context, direct }),
      talk(h, scene, direct),
    );
}

function directDatumsOf({ picked, threads }) {
  if (picked?.guest) return new Set([`guest:${picked.guest}`]);
  if (picked?.table) return new Set([`table:${picked.table}`]);
  // At rest, any thread waiting on the couple's answer stands open in the column.
  return new Set(
    (threads ?? [])
      .filter((t) => !t.resolved && t.waiting && t.item)
      .map((t) => t.item),
  );
}

/** Threads not already drawn open above wait folded here, so Leaf puts no floating pin
 *  over the names on the room. */
function talk(h, { picked, talked }, direct) {
  const about = picked?.guest
    ? `guest:${picked.guest}`
    : picked?.table
      ? `table:${picked.table}`
      : null;
  const others = [...talked].filter((datum) => !direct.has(datum));
  const cards = (datum) =>
    h.div
      .key(datum)
      .class("thread-cards")
      .children(ThreadCards(h, { key: `cards:${datum}`, props: { item: datum } }));
  if (!others.length) return null;
  return h.section
    .key("talk")
    .class("talk")
    .children(
      h.details
        .key("others")
        .attr("data-lf-open-key", "talk")
        .children(
          h.summary.children(
            capital(count(others.length, about ? "other comment" : "comment")),
          ),
          others.map(cards),
        ),
    );
}

/** Somebody who isn't coming after all, who may yet. */
function goneCard(h, Msg, { scene, top }) {
  const guest = scene.reading.byId.get(scene.picked.gone);
  return h.div
    .key(`gone-${guest.id}`)
    .onMount(top())
    .class("card")
    .children(
      h.div.class("card-head").children(h.h2.children(guest.name), back(h, Msg)),
      h.p.class("where").children("Isn’t coming"),
      h.div.class("does").children(
        press(h, "do")
          .on(
            "click",
            Msg.Corrected({
              guest: guest.id,
              change: { coming: true },
              did: `${guest.name} is coming after all`,
            }),
          )
          .children("Is coming after all"),
      ),
    );
}

// ---- Everything at once ------------------------------------------------------------------

function notes(h, Msg, context) {
  const { scene, direct, top } = context;
  return h.div
    .key("notes")
    .onMount(top())
    .class("notes")
    .children(
      troubles(h, Msg, scene),
      exchanges(h, Msg, scene, direct),
      changes(h, Msg, scene),
      news(h, Msg, scene),
      asked(h, Msg, context),
    );
}

function datumSubject(reading, datum) {
  if (!datum) return null;
  const [kind, id] = datum.split(":");
  if (kind === "guest") {
    const guest = reading.byId.get(id);
    if (!guest) return null;
    return {
      name: guest.name,
      where: placeOf(reading, id) ?? "no chair yet",
      pick: { guest: id },
    };
  }
  if (kind === "table") {
    const table = reading.out.tables.get(id);
    if (!table) return null;
    return {
      name: capital(tableName(table)),
      where: "",
      pick: { table: id },
    };
  }
  return null;
}

/** Open exchanges on the room: questions waiting on the couple stand live here, and
 *  recent answered ones show what was asked and what changed, one press from the thread. */
function exchanges(h, Msg, { reading, threads, moved }, direct) {
  const open = (threads ?? []).filter((t) => !t.resolved && t.item);
  if (!open.length) return null;
  const byDatum = new Map();
  for (const t of open) {
    const group = byDatum.get(t.item) ?? [];
    group.push(t);
    byDatum.set(t.item, group);
  }
  const moveFor = (datum) =>
    (moved ?? []).find(
      (m) =>
        m.item === datum ||
        (datum?.startsWith("guest:") && m.who.includes(datum.slice(6))),
    );
  const items = [...byDatum.entries()]
    .filter(([datum]) => datumSubject(reading, datum))
    .sort(([ad, a], [bd, b]) => {
      const aw = a.some((t) => t.waiting) ? 0 : moveFor(ad) ? 1 : 2;
      const bw = b.some((t) => t.waiting) ? 0 : moveFor(bd) ? 1 : 2;
      return aw - bw;
    });
  // Keep every waiting question plus up to 3 recent answered exchanges above the fold.
  const shown = items.filter(([datum], k) => direct.has(datum) || k < 4);
  if (!shown.length) return null;
  return h.section
    .key("exchanges")
    .class("exchanges")
    .children(
      h.h2.children("Notes on the plan"),
      h.ul.children(
        shown.map(([datum, group]) => {
          const subject = datumSubject(reading, datum);
          const move = moveFor(datum);
          const route = move
            ? `${capital(tableName(reading.out.tables.get(move.from)))} → ${tableName(reading.out.tables.get(move.to))}`
            : subject.where
              ? capital(subject.where)
              : "";
          const latest = group.at(-1);
          const isOpenCard = direct.has(datum);
          return h.li
            .key(datum)
            .class(isOpenCard ? "exchange open-card" : "exchange")
            .on("pointerenter", Msg.EyedMove({ id: datum }))
            .on("pointerleave", Msg.EyedMove({ id: null }))
            .children(
              isOpenCard
                ? [
                    press(h, "exchange-head")
                      .key("head")
                      .on("click", Msg.Picked(subject.pick))
                      .on("focus", Msg.EyedMove({ id: datum }))
                      .on("blur", Msg.EyedMove({ id: null }))
                      .children(
                        h.b.children(subject.name),
                        route ? h.span.class("route").children(route) : null,
                      ),
                    h.div
                      .key("cards")
                      .class("thread-cards")
                      .children(
                        ThreadCards(h, {
                          key: `cards:${datum}`,
                          props: { item: datum },
                        }),
                      ),
                  ]
                : press(h, "exchange-row")
                    .key("row")
                    .on("click", Msg.Picked(subject.pick))
                    .on("focus", Msg.EyedMove({ id: datum }))
                    .on("blur", Msg.EyedMove({ id: null }))
                    .children(
                      h.span
                        .class("exchange-top")
                        .children(
                          h.b.children(subject.name),
                          route ? h.span.class("route").children(route) : null,
                        ),
                      latest.userText
                        ? h.q.class("asked").children(latest.userText)
                        : null,
                      latest.agentText
                        ? h.span
                            .class("answered")
                            .children(
                              latest.agent
                                ? [
                                    h.b.class("who-agent").children(latest.agent),
                                    " ",
                                    latest.agentText,
                                  ]
                                : latest.agentText,
                            )
                        : null,
                    ),
            );
        }),
      ),
    );
}

function troubles(h, Msg, { reading, issues }) {
  const big = issues.filter(({ weight, kind }) => weight >= SHOWS && kind !== "seat");
  const small = issues.filter(({ weight }) => weight < SHOWS);
  const loose = reading.guests.filter(({ id }) => !reading.where.get(id));
  const parties = [...Map.groupBy(loose, ({ party }) => party).values()];
  // Where the reason is private the list says only where to look.
  const secret = ({ rule }) => rule?.private;
  const words = (issue) =>
    secret(issue)
      ? `Look at ${tableName(reading.out.tables.get(issue.table))}`
      : issue.says;
  const row = (key, who, words, more, table = null) =>
    h.li.key(key).children(
      press(h)
        .on("click", table ? Msg.Picked({ table }) : Msg.Picked({ guest: who }))
        .children(h.b.children(words), more ? h.span.children(more) : null),
    );
  if (!big.length && !loose.length && !small.length) return null;
  return h.section
    .key("wrong")
    .class("wrong")
    .children(
      big.length || loose.length
        ? h.h2.children("Not right yet")
        : h.h2.children("Nothing wrong"),
      h.ul.children(
        parties.map((party) =>
          row(
            `loose-${party[0].id}`,
            party[0].id,
            `${list(party.map(({ call }) => call))} ${party.length > 1 ? "have" : "has"} no chair`,
            roomFor(reading, party),
          ),
        ),
        big.map((issue) =>
          row(
            `${issue.kind}-${issue.rule?.id ?? ""}-${issue.who.join() || issue.table}`,
            issue.who[0],
            words(issue),
            secret(issue)
              ? ""
              : issue.table
                ? capital(tableName(reading.out.tables.get(issue.table)))
                : "",
            secret(issue) || !issue.who.length ? issue.table : null,
          ),
        ),
      ),
      small.length
        ? h.details
            .key("small")
            .attr("data-lf-open-key", "small")
            .children(
              h.summary.children(
                `${capital(count(small.length, "smaller wish", "smaller wishes"))} not met`,
              ),
              h.ul.children(
                small.map((issue) =>
                  row(
                    `${issue.kind}-${issue.rule?.id ?? ""}-${issue.who.join() || issue.table}`,
                    issue.who[0],
                    words(issue),
                    secret(issue) ? "" : clash(reading, issue),
                    secret(issue) || !issue.who.length ? issue.table : null,
                  ),
                ),
              ),
            )
        : null,
    );
}

// The longest run of free chairs at any table, against how many they are.
function roomFor(reading, party) {
  const together = party[0].party;
  const mate = reading.out.parties.get(together).find((id) => reading.where.get(id));
  if (mate) {
    const chair = reading.out.chairs.get(reading.where.get(mate));
    const taken = new Set(reading.where.values());
    const beside = chair.beside.some((id) => !taken.has(id));
    return beside
      ? `There is a free chair beside ${reading.byId.get(mate).call}`
      : `Both chairs beside ${reading.byId.get(mate).call} are taken`;
  }
  const free = freeAt(reading);
  const most = Math.max(...free.values());
  const at = [...free]
    .filter(([, n]) => n === most)
    .map(([id]) => tableName(reading.out.tables.get(id)));
  return most >= party.length
    ? `${capital(list(at.slice(0, 2)))} has ${count(most, "free chair")}`
    : `No table has more than ${count(most, "free chair")}`;
}
const freeAt = (reading) =>
  new Map(
    [...reading.out.idsAt].map(([id, chairs]) => [
      id,
      chairs.length -
        sitting(reading.out, reading.where, id).filter(({ guest }) => guest).length,
    ]),
  );

// Two rules that can't both be kept, whoever sits where.
function clash(reading, issue) {
  if (!issue.rule) return "";
  const rules = [...reading.out.rules];
  const apart = rules.find(
    (rule) =>
      (rule.kind === "apart" || rule.kind === "notbeside") &&
      rule.a &&
      rule !== issue.rule &&
      issue.rule.who &&
      (issue.rule.kind === "same" || issue.rule.kind === "beside") &&
      rule.a.some((id) => issue.rule.who.includes(id)) &&
      rule.b.some((id) => issue.rule.who.includes(id)),
  );
  return apart
    ? apart.private
      ? "Can’t be, with a private rule"
      : `Can’t be, with “${ruleWords(apart, (id) => reading.byId.get(id).call)}”`
    : "";
}

/** What they have settled that hasn't been handed over, and the one press that does it. */
function changes(h, Msg, { reading }) {
  const text = changeLines(reading).join("\n");
  const sent = reading.sent.plan;
  if (!text && !sent) return null;
  const same = sent?.text === text;
  return h.section
    .key("changes")
    .class("changes")
    .children(
      h.h2.children(
        same
          ? `Handed over ${shortDay(sent.on ?? reading.value.read)}`
          : "Your changes",
      ),
      h.ul.children(
        changeLines(reading, true).map((line, k) => h.li.key(String(k)).children(line)),
      ),
      h.div.class("does").children(
        same || !text
          ? null
          : press(h, "do")
              .key("send")
              .on(
                "click",
                Msg.Sent({
                  paper: "plan",
                  text,
                  did: "Handed over these changes to the plan",
                }),
              )
              .children("Hand these to the agent"),
        sent && same
          ? press(h, "link")
              .key("undo")
              .on("click", Msg.TookBack({ verb: "send", unit: "plan" }))
              .children("Take it back")
          : null,
      ),
    );
}
/** Each change in words that stand alone; `aloud` keeps private rules out of them. */
export function changeLines(reading, aloud = false) {
  const { value, where, out, byId } = reading;
  const table = (chair) =>
    chair
      ? tableName(
          out.tables.get(chair.split(".")[0]) ??
            value.tables.find(({ id }) => id === chair.split(".")[0]),
        )
      : null;
  const routes = new Map();
  for (const { id } of reading.guests) {
    const [from, to] = [table(value.seats[id]), table(where.get(id))];
    if (from === to) continue;
    const route = !from
      ? `sit${"\u0000"} at ${to}`
      : !to
        ? `without a chair, from ${from}`
        : `from ${from} to ${to}`;
    routes.set(route, [...(routes.get(route) ?? []), byId.get(id).name]);
  }
  return [
    ...[...routes].map(
      ([route, who]) =>
        `${list(who)} ${route.replace("\u0000", who.length > 1 ? "" : "s")}`,
    ),
    ...(reading.arranged?.tables ? [tableChanges(reading)].flat() : []),
    ...Object.entries(reading.facts)
      .map(([id, fact]) => {
        const was = value.guests.find((guest) => guest.id === id);
        const parts = [];
        if (fact.name && (!was || fact.name !== was.name))
          parts.push(`${was?.name ?? id} is ${fact.name}`);
        const who = fact.name ?? was?.name ?? id;
        if (fact.plate && (!was || fact.plate !== was.plate || was.guess))
          parts.push(`${who} eats ${PLATES[fact.plate] ?? fact.plate}`);
        if (fact.note !== undefined && (!was || fact.note !== (was.note ?? "")))
          parts.push(fact.note ? `${who}: ${fact.note}` : `Nothing to mind for ${who}`);
        if (fact.coming !== undefined) {
          const alreadySame =
            was && Boolean(was.silent) === false && Boolean(was.gone) === !fact.coming;
          if (!alreadySame)
            parts.push(fact.coming ? `${who} is coming` : `${who} isn’t coming`);
        }
        return parts.length ? parts.join("; ") : null;
      })
      .filter(Boolean),
    ...Object.entries(reading.said)
      .map(([id, change]) => {
        const was = value.rules.find((rule) => rule.id === id);
        if (!was) {
          if (!change.kind && !change.text) return null;
          return change.did;
        }
        const samePick = change.pick === undefined || change.pick === was.pick;
        const sameStruck =
          change.struck === undefined || Boolean(change.struck) === Boolean(was.struck);
        const samePrivate =
          change.private === undefined ||
          Boolean(change.private) === Boolean(was.private);
        if (samePick && sameStruck && samePrivate) return null;
        return aloud && reading.rules.find((rule) => rule.id === id)?.private
          ? "A private rule changed"
          : change.did;
      })
      .filter(Boolean),
  ];
}
function tableChanges({ value, tables }) {
  const was = new Map(value.tables.map((table) => [table.id, table]));
  const is = new Map(tables.map((table) => [table.id, table]));
  return [
    ...tables
      .filter(({ id }) => !was.has(id))
      .map((table) => `${capital(tableName(table))} is new, a round of ${table.seats}`),
    ...value.tables
      .filter(({ id }) => !is.has(id))
      .map((table) => `${capital(tableName(table))} is gone`),
    ...tables
      .filter(
        (table) =>
          was.has(table.id) &&
          ["x", "y", "turn"].some(
            (key) => (was.get(table.id)[key] ?? 0) !== (table[key] ?? 0),
          ),
      )
      .map((table) => `${capital(tableName(table))} stands differently`),
  ];
}

function news(h, Msg, { reading, open }) {
  const { news: items = [], since, replies } = reading.value;
  if (!items.length) return null;
  const name = (id) => reading.byId.get(id).call;
  const words = (item) => {
    if (item.moved) {
      const now = reading.where.get(item.moved.who);
      const [from, to] = [item.moved.from, item.moved.to].map((chair) =>
        tableName(reading.value.tables.find(({ id }) => id === chair.split(".")[0])),
      );
      const still = reading.issues.find(
        ({ kind, who }) => kind === "alone" && who[0] === item.moved.who,
      );
      const left = `${name(item.moved.who)} moved from ${from} to ${to}`;
      return now === item.moved.to
        ? `${left}${still ? " and knows nobody there" : ""}.`
        : `${left}, and you moved them on to ${placeOf(reading, item.moved.who) ?? "the door"}.`;
    }
    const rule = reading.rules.find(
      ({ from, struck }) => from === item.reply && !struck,
    );
    const party = reading.guests.filter(
      ({ replies: own, late }) => late && own.includes(item.reply),
    );
    if (party.length) {
      const loose = party.filter(({ id }) => !reading.where.get(id));
      return loose.length
        ? `${list(loose.map(({ call }) => call))} ${loose.length > 1 ? "have" : "has"} no chair yet. ${roomFor(reading, loose)}.`
        : `${list(party.map(({ call }) => call))} sit${party.length > 1 ? "" : "s"} at ${placeOf(reading, party[0].id)} now.`;
    }
    if (rule) {
      const broken = reading.issues.find((issue) => issue.rule?.id === rule.id);
      return broken
        ? `${broken.says}. Left for you to move.`
        : "Kept, as you have it now.";
    }
    return "";
  };
  // The letter an open rule shows stands under that rule, and nowhere else.
  const shown = reading.rules.find(({ id }) => id === open)?.from;
  return h.section
    .key("news")
    .class("news")
    .children(
      h.h2.children(`Since ${longDay(since).split(" ")[0]}`),
      h.ul.children(
        items.map((item) => {
          const reply = replies.find(({ id }) => id === item.reply);
          const closed = reading.rules.some(
            ({ from, private: hidden }) => from === item.reply && hidden,
          );
          const day = longDay(item.on).split(" ")[0];
          const about =
            item.moved?.who ??
            reading.guests.find(
              ({ replies: own, late }) => late && own.includes(item.reply),
            )?.id;
          return h.li.key(item.reply).children(
            closed
              ? h.details
                  .class("closed")
                  .attr("data-lf-open-key", `news-${item.reply}`)
                  .children(
                    h.summary.children(`${reply.by}, ${day}, privately`),
                    h.p.class("what").children(words(item)),
                    item.reply === shown ? null : mail(h, reply, false),
                  )
              : [
                  h.p
                    .key("what")
                    .class("what")
                    .children(
                      h.b.children(reply.by),
                      `, ${day}. `,
                      h.q.children(item.quote ?? reply.text),
                      ` ${words(item)}`,
                    ),
                  about
                    ? press(h, "link")
                        .key("see")
                        .on("click", Msg.Picked({ guest: about }))
                        .children(`See ${name(about)}`)
                    : null,
                ],
          );
        }),
      ),
    );
}

/** What somebody wrote, whole; folded where a rule read from it is private. */
export function mail(h, reply, closed, quotes = []) {
  const marks = itemMarks(`reply:${reply.id}`, null, {
    identity: `reply:${reply.id}`,
    label: `What ${reply.by} wrote`,
  });
  let words = [reply.text];
  for (const quote of quotes)
    words = words.flatMap((part) =>
      typeof part === "string" && part.includes(quote)
        ? [
            part.slice(0, part.indexOf(quote)),
            h.mark.key(quote).children(quote),
            part.slice(part.indexOf(quote) + quote.length),
          ]
        : [part],
    );
  const body = h.blockquote
    .key("words")
    .attrs(marks)
    .children(
      h.p.children(words),
      reply.english ? h.p.class("english").children(reply.english) : null,
    );
  return closed
    ? h.details
        .key(`mail-${reply.id}`)
        .class("mail closed")
        .attr("data-lf-open-key", `mail-${reply.id}`)
        .children(h.summary.children("Private"), body)
    : h.div.key(`mail-${reply.id}`).class("mail").children(body);
}

// ---- The rules ----------------------------------------------------------------------------

/** Where a rule is said in plain words: over the whole list, or in a guest's own card,
 *  where it is about them. */
function sayBox(h, Msg, { scene, model, understood, enter, guest = "" }) {
  const { reading } = scene;
  const name = (id) => reading.byId.get(id)?.call ?? id;
  const text = model.saying[guest] ?? "";
  const known = text.trim() ? understood(reading, text, model.meant, guest) : null;
  return h.div
    .key("say")
    .class("say")
    .children(
      h.div.class("line").children(
        h.input
          .onMount(enter({ field: "say" }))
          .attrs({
            type: "text",
            name: "say-rule",
            "aria-label": guest ? `A rule about ${name(guest)}` : "Add a rule",
            placeholder: guest ? "Not with…" : "Keep Carol away from the band",
            autocomplete: "off",
          })
          .value(text)
          .on("input", ({ value }) => Msg.Saying({ value })),
        press(h, "do")
          .attr("disabled", text.trim() ? undefined : "")
          .on("click", Msg.Ruled())
          .children("Add"),
      ),
      text.trim()
        ? h.div
            .key("read")
            .class("read")
            .attr("aria-live", "polite")
            .children(
              known
                ? h.p.children(
                    already(reading, known)
                      ? already(reading, known).private
                        ? "That’s a rule already, a private one"
                        : "That’s a rule already"
                      : ruleWords(known, name),
                  )
                : h.p
                    .class("none")
                    .children(
                      "Kept as a note in your words. It moves nobody until it’s read.",
                    ),
              (known?.doubts ?? []).map((doubt) =>
                h.p
                  .key(doubt.word)
                  .class("which")
                  .children(
                    `Which ${capital(doubt.word)}?`,
                    doubt.or.map((id) =>
                      press(h, "pick")
                        .key(id)
                        .attr("aria-pressed", String(id === doubt.picked))
                        .on("click", Msg.Meant({ word: doubt.word, guest: id }))
                        .children(reading.byId.get(id).name),
                    ),
                  ),
              ),
            )
        : null,
    );
}

function asked(h, Msg, { scene, model, understood, enter }) {
  const { reading } = scene;
  const broken = new Set(reading.issues.map(({ rule }) => rule?.id).filter(Boolean));
  const unsure = reading.rules.filter(
    (rule) => rule.unsure && !rule.pick && !rule.struck,
  );
  const order = (rule) =>
    rule.struck ? 3 : rule.own ? 0 : broken.has(rule.id) ? 1 : 2;
  const sorted = reading.rules
    .filter((rule) => !unsure.includes(rule))
    .toSorted((a, b) => order(a) - order(b));
  const [closed, rules] = [
    sorted.filter((rule) => rule.private),
    sorted.filter((rule) => !rule.private),
  ];
  const fix = fixes(h, Msg, { scene, model });
  const item = (rule) =>
    ruleItem(h, Msg, {
      fix,
      rule,
      reading,
      open: model.open === rule.id,
      broken: broken.has(rule.id),
    });
  return h.section
    .key("asked")
    .class("asked")
    .children(
      h.h2.children("What people asked for"),
      sayBox(h, Msg, { scene, model, understood, enter }),
      unsure.length
        ? h.ul.key("unsure").class("rules").children(unsure.map(item))
        : null,
      h.ul.key("rules").class("rules").children(rules.map(item)),
      closed.length
        ? h.details
            .key("closed")
            .class("closed")
            .attr("data-lf-open-key", "private-rules")
            .children(
              h.summary.children(`${capital(count(closed.length, "private rule"))}`),
              h.ul.class("rules").children(
                closed.map((rule) =>
                  ruleItem(h, Msg, {
                    rule,
                    reading,
                    fix,
                    open: model.open === rule.id,
                    broken: broken.has(rule.id),
                    bare: true,
                  }),
                ),
              ),
            )
        : null,
    );
}

export function ruleItem(
  h,
  Msg,
  { rule, reading, open, broken, bare = false, fix = null },
) {
  const name = (id) => reading.byId.get(id)?.call ?? id;
  const full = (id) => reading.byId.get(id)?.name ?? id;
  const words = ruleWords(rule, name);
  const reply = reading.value.replies.find(({ id }) => id === rule.from);
  const hidden = rule.private && !open && !bare;
  const waits =
    rule.struck || rule.kind === "note"
      ? []
      : subjects(rule)
          .filter((id) => reading.out.guests.has(id) && !reading.where.get(id))
          .map(name);
  const cls = `rule${rule.struck ? " struck" : broken ? " broken" : ""}${open ? " open" : ""}`;
  return h.li
    .key(rule.id)
    .class(cls)
    .attrs(
      itemMarks(`rule:${rule.id}`, null, {
        identity: `rule:${rule.id}`,
        label: hidden ? "A private rule" : words,
      }),
    )
    .children(
      h.div.class("head").children(
        press(h, "words")
          .attr("aria-expanded", String(open))
          .on("click", Msg.Opened({ rule: rule.id }))
          .children(
            h.span
              .class("state")
              .attr("title", rule.struck ? "Struck out" : broken ? "Not kept" : "Kept")
              .children(),
            h.span.children(
              hidden ? "Something private" : words,
              !hidden && waits.length
                ? h.span
                    .class("waits")
                    .children(
                      ` once ${list(waits)} ${waits.length > 1 ? "have" : "has"} a chair`,
                    )
                : null,
            ),
          ),
        press(h, "strike")
          .attr(
            "aria-label",
            rule.struck ? "Put this rule back" : "Strike this rule out",
          )
          .on(
            "click",
            Msg.Changed({
              rule: rule.id,
              change: { struck: !rule.struck },
              did: `${rule.struck ? "Put back" : "Struck out"} the rule: ${ruleWords(rule, full)}`,
            }),
          )
          .children(rule.struck ? "Put back" : symbolSvg(h, "cross", "icon")),
      ),
      broken && !hidden && !rule.struck && clash(reading, { rule })
        ? h.p.key("clash").class("clash").children(clash(reading, { rule }))
        : null,
      rule.unsure && !rule.struck && (!rule.pick || open)
        ? h.div
            .key("unsure")
            .class("which")
            .children(
              h.p.children(
                rule.unsure.ask,
                reply ? h.q.children(rule.says ?? rule.quote) : null,
              ),
              rule.unsure.or.map((id) =>
                press(h, "pick")
                  .key(id)
                  .attr("aria-pressed", String((rule.pick ?? null) === id))
                  .on(
                    "click",
                    Msg.Changed({
                      rule: rule.id,
                      change: { pick: id },
                      did: `“${rule.says ?? rule.quote}” means ${full(id)}`,
                    }),
                  )
                  .children(full(id)),
              ),
            )
        : null,
      open
        ? h.div
            .key("source")
            .class("source")
            .children(
              reply
                ? [
                    h.p
                      .key("by")
                      .class("by")
                      .children(`${reply.by}, by ${reply.via}, ${shortDay(reply.on)}`),
                    mail(h, reply, false, [rule.quote]),
                  ]
                : h.p
                    .key("you")
                    .class("by")
                    .children(
                      rule.own
                        ? `You said: “${rule.text}”`
                        : `You said, ${shortDay(rule.on)}: “${rule.quote}”`,
                    ),
              broken && !rule.struck ? fix : null,
              press(h, "link")
                .key("hide")
                .on(
                  "click",
                  Msg.Changed({
                    rule: rule.id,
                    change: { private: !rule.private },
                    did: `${rule.private ? "No longer private" : "Private"}: ${ruleWords(rule, full)}`,
                  }),
                )
                .children(rule.private ? "Not private" : "Make private"),
            )
        : null,
    );
}

// ---- One guest ----------------------------------------------------------------------------

const back = (h, Msg) =>
  press(h, "close")
    .key("close")
    .attr("aria-label", "Close")
    .on("click", Msg.Closed())
    .children(symbolSvg(h, "cross", "icon"));

function guestCard(h, Msg, { scene, model, whys, understood, enter, leave, top }) {
  const { reading, out, best, picked } = scene;
  const guest = reading.byId.get(picked.guest);
  // While somebody is in hand the card keeps to where they sat, so that nothing in it
  // moves as they pass over the chairs.
  const where = scene.carry ? reading.where : scene.where;
  const chair = where.get(guest.id);
  const sat = new Map([...where].map(([id, at]) => [at, id]));
  const table = chair && out.tables.get(out.chairs.get(chair).table);
  const name = (id) => reading.byId.get(id).call;
  const party = picked.party;
  const others = out.parties.get(guest.party).filter((id) => id !== guest.id);
  const at = (id) => (where.get(id) ? out.chairs.get(where.get(id)).table : null);
  const here = others.filter((id) => at(id) === at(guest.id));
  const elsewhere = Map.groupBy(
    others.filter((id) => at(id) !== at(guest.id)),
    at,
  );
  const mine = reading.rules.filter(
    (rule) => !rule.struck && subjects(rule).includes(guest.id),
  );
  const broken = new Set(reading.issues.map(({ rule }) => rule?.id).filter(Boolean));
  const quotes = mine.map(({ quote }) => quote).filter(Boolean);
  // The letter an open rule shows stands under that rule, and nowhere else.
  const opened = mine.find(({ id }) => id === model.open);
  const shown = opened?.from;
  const letters = reading.value.replies
    .filter(({ id }) => guest.replies.includes(id) && id !== shown)
    .toReversed();
  const closed = (id) => reading.rules.some((rule) => rule.from === id && rule.private);
  const wrong = reading.issues.filter(({ who }) => who.includes(guest.id));
  // Other tables only, best first: those that break what must hold come last.
  const listed = (best ?? [])
    .filter(
      ({ id, offer }) =>
        offer.put &&
        out.chairs.get(id).table !== out.chairs.get(reading.where.get(guest.id))?.table,
    )
    .slice(0, 3);
  const correct = (change, did) => Msg.Corrected({ guest: guest.id, change, did });
  const beside = chair
    ? out.chairs.get(chair).beside.map((id) => [id, sat.get(id)])
    : [];
  const across = chair ? sat.get(out.chairs.get(chair).across[0]) : null;
  // Of the two chairs beside, the one a step on is at the left hand.
  const left = chair
    ? beside.find(([id]) => {
        const [a, b] = [out.chairs.get(id).at, out.chairs.get(chair).at];
        const size = out.byTable.get(table.id).length;
        return (a - b + size) % size === 1;
      })?.[1]
    : null;
  const right = beside.map(([, id]) => id).find((id) => id && id !== left);
  const neighbour = (side, id) =>
    id &&
    h.li
      .key(side)
      .children(
        h.span.children(side),
        h.span
          .class("whom")
          .children(h.b.children(name(id)), ` ${common(guest, reading.byId.get(id))}`),
      );
  return h.div
    .key(`guest-${guest.id}`)
    .onMount(top())
    .class("card")
    .children(
      h.div
        .key("head")
        .class("card-head")
        .children(
          guest.late &&
            (guest.added ||
              guest.name.includes("’s guest") ||
              reading.value.guests
                .find((one) => one.id === guest.id)
                ?.name.includes("’s guest"))
            ? h.input
                .key("name")
                .onMount(leave())
                .class("rename")
                .attrs({ name: "guest-name", "aria-label": "Their name" })
                .value(model.naming[guest.id] ?? guest.name)
                .on("input", ({ value }) => Msg.Naming({ guest: guest.id, value }))
                .on("change", ({ value }) =>
                  value.trim() && value.trim() !== guest.name
                    ? correct(
                        { name: value.trim(), call: value.trim().split(" ")[0] },
                        `${guest.name} is ${value.trim()}`,
                      )
                    : undefined,
                )
            : h.h2.key("name").children(guest.name),
          back(h, Msg),
        ),
      h.p
        .key("where")
        .class("where")
        .children(
          [
            table ? capital(tableName(table)) : "No chair yet",
            guest.age === null
              ? null
              : guest.age === 0
                ? "a baby"
                : guest.age < 18
                  ? `${count(guest.age, "year")} old`
                  : null,
            here.length ? `with ${list(here.map(name))}` : null,
            guest.silent ? "hasn’t answered" : null,
          ]
            .filter(Boolean)
            .join(", "),
        ),
      elsewhere.size
        ? h.p
            .key("apart")
            .class("came")
            .children(
              `Came with ${list([...elsewhere].map(([id, some]) => `${list(some.map(name))}, who ${some.length > 1 ? "are" : "is"} ${id ? `at ${tableName(out.tables.get(id))}` : "without a chair"}`))}`,
            )
        : null,
      scene.carry && !scene.carry.hand
        ? model.narrow
          ? null
          : carryDoes(h, Msg, scene)
        : h.div
            .key("does")
            .class("does")
            .children(
              party.length > 1
                ? press(h, "do")
                    .key("all")
                    .on(
                      "click",
                      Msg.Lifted({ guest: guest.id, alone: false, hand: false }),
                    )
                    .children(
                      party.length === 2
                        ? "Pick up both"
                        : `Pick up all ${party.length}`,
                    )
                : null,
              press(h, party.length > 1 ? "plain" : "do")
                .key("one")
                .on("click", Msg.Lifted({ guest: guest.id, alone: true, hand: false }))
                .children(
                  party.length > 1 ? `Only ${guest.call}` : `Pick up ${guest.call}`,
                ),
              press(h, "link")
                .key("comment")
                .on("click", Msg.Commented({ item: `guest:${guest.id}` }))
                .children("Comment"),
            ),
      h.div
        .key(`cards:guest:${guest.id}`)
        .class("thread-cards")
        .children(
          ThreadCards(h, {
            key: `cards:guest:${guest.id}`,
            props: { item: `guest:${guest.id}` },
          }),
        ),
      best
        ? h.div
            .key("best")
            .class("best")
            .children(
              h.h3.children(
                !listed.length || scene.tones.get(listed[0].table) === "good"
                  ? "Best chairs"
                  : listed[0].offer.hard
                    ? "No table is right"
                    : "Nearest to right",
              ),
              h.ul.children(
                listed.map(({ id, table: to, offer }) => {
                  const said = whys(reading, scene.carry.who, offer);
                  return h.li.key(to).children(
                    press(h)
                      .on("click", Msg.Put({ who: scene.carry.who, chair: id }))
                      .on("pointerenter", ({ pointerType }) =>
                        pointerType === "touch" ? undefined : Msg.Over({ chair: id }),
                      )
                      .children(
                        h.b.children(capital(tableName(out.tables.get(to)))),
                        said.length
                          ? said.slice(0, 3).map((why, k) =>
                              h.span
                                .key(String(k))
                                .class(
                                  why.hard
                                    ? "hard"
                                    : why.bad
                                      ? "bad"
                                      : why.good
                                        ? "good"
                                        : "",
                                )
                                .children(
                                  why.mends ? h.s.children(why.says) : why.says,
                                ),
                            )
                          : h.span.children("Nothing against it"),
                      ),
                  );
                }),
              ),
            )
        : null,
      scene.trades.length && !opened && !scene.carry
        ? tradeList(h, Msg, {
            scene,
            model,
            title: chair ? "Better" : `Room for ${list(party.map(name))}`,
          })
        : null,
      wrong.length && !scene.carry
        ? h.ul
            .key("wrong")
            .class("card-wrong")
            .children(
              wrong
                .filter(({ kind, rule }) => kind !== "seat" && !rule?.private)
                .map((issue) =>
                  h.li
                    .key(`${issue.kind}-${issue.rule?.id ?? ""}`)
                    .class(issue.weight >= SHOWS ? "bad" : "")
                    .children(issue.says),
                ),
            )
        : null,
      chair && !scene.carry
        ? h.div
            .key("chair")
            .class("chair-view")
            .children(
              fromChair(h, out, sat, chair),
              h.ul
                .class("sides")
                .children(
                  neighbour("Left", left),
                  neighbour("Right", right),
                  neighbour("Across", across),
                ),
            )
        : null,
      h.div
        .key("facts")
        .class("facts")
        .children(
          h.label.key("plate").children(
            h.span.children("Eats"),
            h.select
              .attrs({ name: "plate" })
              .value(guest.plate ?? "")
              .on("change", ({ value }) =>
                correct({ plate: value }, `${guest.name} eats ${PLATES[value]}`),
              )
              .children(
                [
                  ...(PLATES[guest.plate] ? [] : [["", "not chosen yet"]]),
                  ...Object.entries(PLATES),
                ].map(([id, words]) =>
                  h.option
                    .key(id)
                    .attrs({ value: id, ...(guest.plate === id && { selected: "" }) })
                    .children(words),
                ),
              ),
          ),
          h.label.key("note").children(
            h.span.children("Mind"),
            h.input
              .onMount(leave())
              .attrs({ name: "note", placeholder: "nothing", autocomplete: "off" })
              .value(model.naming[`${guest.id}/note`] ?? guest.note ?? "")
              .on("input", ({ value }) =>
                Msg.Naming({ guest: `${guest.id}/note`, value }),
              )
              .on("change", ({ value }) =>
                value.trim() !== (guest.note ?? "")
                  ? correct(
                      { note: value.trim() },
                      value.trim()
                        ? `${guest.name}: ${value.trim()}`
                        : `Nothing to mind for ${guest.name}`,
                    )
                  : undefined,
              ),
          ),
          guest.langs.length && !(guest.langs.length === 1 && guest.langs[0] === "en")
            ? h.p
                .key("langs")
                .children(
                  h.span.children("Speaks"),
                  list(guest.langs.map((lang) => LANGS[lang])),
                )
            : null,
        ),
      guest.guess && PLATES[guest.plate] && !guest.note?.endsWith("?")
        ? h.div
            .key("guess")
            .class("which")
            .children(
              h.p.children(
                `Nobody has said. ${capital(PLATES[guest.plate])} is a guess.`,
              ),
              press(h, "pick")
                .on(
                  "click",
                  correct(
                    { plate: guest.plate },
                    `${guest.name} eats ${PLATES[guest.plate]}`,
                  ),
                )
                .children(`${capital(PLATES[guest.plate])} is right`),
            )
        : null,
      guest.note?.endsWith("?") && !guest.checked
        ? h.div
            .key("doubt")
            .class("which doubt")
            .children(
              h.p.children(`Only guessed from the message: ${guest.note}`),
              press(h, "pick")
                .key("yes")
                .on(
                  "click",
                  correct(
                    { note: guest.note.slice(0, -1) },
                    `${guest.name}: ${guest.note.slice(0, -1)}, for certain`,
                  ),
                )
                .children(capital(guest.note.slice(0, -1))),
              press(h, "pick")
                .key("milk")
                .on(
                  "click",
                  correct({ note: "no milk" }, `${guest.name}: no milk, not vegan`),
                )
                .children("Just no milk"),
              press(h, "pick")
                .key("all")
                .on("click", correct({ note: "" }, `${guest.name} eats everything`))
                .children("Eats everything"),
            )
        : null,
      sayBox(h, Msg, { scene, model, understood, enter, guest: guest.id }),
      mine.length
        ? h.ul
            .key("rules")
            .class("rules")
            .children(
              mine.map((rule) =>
                ruleItem(h, Msg, {
                  rule,
                  reading,
                  fix: chair ? fixes(h, Msg, { scene, model }) : null,
                  open: model.open === rule.id,
                  broken: broken.has(rule.id),
                }),
              ),
            )
        : null,
      letters.length
        ? h.div
            .key("letters")
            .class("letters")
            .children(
              letters.map((reply) =>
                h.div
                  .key(reply.id)
                  .children(
                    h.p
                      .class("by")
                      .children(`${reply.by}, by ${reply.via}, ${shortDay(reply.on)}`),
                    mail(h, reply, closed(reply.id), closed(reply.id) ? [] : quotes),
                  ),
              ),
            )
        : null,
      h.div
        .key("last")
        .class("does last")
        .children(
          guest.silent
            ? press(h, "link")
                .key("yes")
                .on("click", correct({ coming: true }, `${guest.name} is coming`))
                .children("Is coming")
            : null,
          press(h, "link")
            .key("no")
            .on("click", correct({ coming: false }, `${guest.name} isn’t coming`))
            .children("Isn’t coming"),
          guest.party !== "couple"
            ? press(h, "link")
                .key("plus")
                .on("click", Msg.Brought({ guest: guest.id }))
                .children("Is bringing somebody")
            : null,
        ),
    );
}

// ---- One table ----------------------------------------------------------------------------

function tableCard(h, Msg, { scene, model, top }) {
  const { reading, out, where, picked, trades } = scene;
  const table = out.tables.get(picked.table);
  const seats = sitting(out, where, table.id);
  const own = seats.filter(({ guest }) => guest);
  const wrong = reading.issues.filter((issue) => issue.table === table.id);
  const nudge = (words, icon, x, y) =>
    press(h, "nudge")
      .key(words)
      .attr("aria-label", `Move ${words}`)
      .on("click", Msg.Nudged({ table: table.id, x, y }))
      .children(symbolSvg(h, icon, "icon"));
  return h.div
    .key(`table-${table.id}`)
    .onMount(top())
    .class("card")
    .children(
      h.div
        .key("head")
        .class("card-head")
        .children(h.h2.children(capital(tableName(table))), back(h, Msg)),
      h.p
        .key("where")
        .class("where")
        .children(
          own.length === seats.length
            ? `All ${seats.length} chairs taken`
            : own.length
              ? `${own.length} at ${seats.length} chairs`
              : `${capital(count(seats.length, "free chair"))}`,
        ),
      h.div
        .key(`cards:table:${table.id}`)
        .class("thread-cards")
        .children(
          ThreadCards(h, {
            key: `cards:table:${table.id}`,
            props: { item: `table:${table.id}` },
          }),
        ),
      wrong.length
        ? h.ul
            .key("wrong")
            .class("card-wrong")
            .children(
              wrong
                .filter(({ rule }) => !rule?.private)
                .map((issue) =>
                  h.li
                    .key(`${issue.kind}-${issue.rule?.id ?? ""}-${issue.who.join()}`)
                    .class(issue.weight >= SHOWS ? "bad" : "")
                    .children(issue.says),
                ),
            )
        : null,
      wrong.some(({ rule }) => rule?.private)
        ? h.ul
            .key("private")
            .class("rules")
            .children(
              [
                ...new Set(
                  wrong.map(({ rule }) => rule).filter((rule) => rule?.private),
                ),
              ].map((rule) =>
                ruleItem(h, Msg, {
                  rule,
                  reading,
                  open: model.open === rule.id,
                  broken: true,
                }),
              ),
            )
        : null,
      trades.length
        ? tradeList(h, Msg, { scene, model, title: "Better" })
        : wrong.length
          ? h.p
              .key("none")
              .class("where")
              .children("No swap mends this without upsetting more.")
          : null,
      h.ul
        .key("round")
        .class("round")
        .children(
          own.map(({ chair, guest }) => {
            const who = reading.byId.get(guest);
            return h.li.key(chair).children(
              press(h)
                .on("click", Msg.Picked({ guest }))
                .children(
                  h.b.children(who.name),
                  h.span.children(
                    [PLATES[who.plate], who.note].filter(Boolean).join(", "),
                  ),
                ),
            );
          }),
        ),
      h.div
        .key("does")
        .class("does table-does")
        .children(
          press(h, "plain")
            .key("turn")
            .on("click", Msg.Turned({ table: table.id }))
            .children(table.long ? "Turn" : "Turn by a chair"),
          h.span
            .key("nudges")
            .class("nudges")
            .children(
              nudge("left", "previous", -22.5, 0),
              nudge("up", "up", 0, -22.5),
              nudge("down", "down", 0, 22.5),
              nudge("right", "next", 22.5, 0),
            ),
          table.long || own.length
            ? null
            : press(h, "link")
                .key("gone")
                .on("click", Msg.RemovedTable({ table: table.id }))
                .children("Take away"),
          press(h, "link")
            .key("comment")
            .on("click", Msg.Commented({ item: `table:${table.id}` }))
            .children("Comment"),
        ),
    );
}
/** What would mend the rule that is open, under it. */
const fixes = (h, Msg, context) =>
  context.scene.trades.length
    ? tradeList(h, Msg, { ...context, title: "Better" })
    : h.p
        .key("none")
        .class("clear")
        .children("No swap mends this without upsetting more.");

/** Changes that would help, each drawn on the room while it is pointed at. */
function tradeList(h, Msg, { scene, model, title }) {
  const { reading, out, where, trades } = scene;
  const name = (id) => reading.byId.get(id).call;
  const table = (id) => tableName(out.tables.get(id));
  const closed = ({ rule }) => rule?.private && rule.id !== model.open;
  // Those who sit down where there are chairs enough, and who shifts to let them.
  const alongWords = (to, who, put) => {
    const come = who.filter((id) => out.chairs.get(where.get(id))?.table !== to);
    const shift = put.moved.map(name);
    return `${list(come.map(name))} to ${table(to)}${shift.length ? `, and ${list(shift)} ${shift.length > 1 ? "move" : "moves"} along` : ""}`;
  };
  // Everybody else who changes tables, by where they go.
  const elsewhere = (put, who) => {
    const at = (map, id) => out.chairs.get(map.get(id))?.table;
    const movers = [...put.where.keys()].filter(
      (id) => !who.includes(id) && at(where, id) !== at(put.where, id),
    );
    return list(
      [...Map.groupBy(movers, (id) => at(put.where, id))].map(
        ([to, ids]) => `${list(ids.map(name))} to ${table(to)}`,
      ),
    );
  };
  return h.div
    .key("better")
    .class("better")
    .children(
      h.h3.children(title),
      h.ul.children(
        trades.map(({ n, on, who, others, brought, table: at, put, mends, upsets }) =>
          h.li
            .key(String(n))
            .class(on ? "on" : "")
            .children(
              press(h)
                .on("click", Msg.Took({ trade: n }))
                .on("pointerenter", Msg.Eyed({ trade: n }))
                .on("pointerleave", Msg.Eyed({ trade: null }))
                .on("focus", Msg.Eyed({ trade: n }))
                .on("blur", Msg.Eyed({ trade: null }))
                .children(
                  h.b.children(
                    others
                      ? `${capital(table(at))}${brought?.length ? `, with ${list(brought.map(name))}` : ""}, and ${elsewhere(put, who)}`
                      : at
                        ? alongWords(at, who, put)
                        : tradeWords(out, where, who, put, name),
                  ),
                  mends
                    .filter(({ kind }) => kind !== "seat")
                    .slice(0, 2)
                    .map((issue, k) =>
                      h.span
                        .key(`m${k}`)
                        .class("good")
                        .children(
                          closed(issue)
                            ? "Settles a private rule"
                            : h.s.children(issue.says),
                        ),
                    ),
                  upsets.slice(0, 2).map((issue, k) =>
                    h.span
                      .key(`u${k}`)
                      .class("bad")
                      .children(
                        closed(issue) ? "Upsets a private rule" : `But ${issue.says}`,
                      ),
                  ),
                ),
            ),
        ),
      ),
    );
}
function tradeWords(out, where, who, put, name) {
  const table = tableName(out.tables.get(out.chairs.get(put.where.get(who[0])).table));
  return put.moved.length
    ? `${list(who.map(name))} swap${who.length > 1 ? "" : "s"} with ${list(put.moved.map(name))}`
    : `${list(who.map(name))} to ${table}`;
}
export { share };
