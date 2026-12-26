/* What leaves the room: the kitchen's list, the place cards, the plan for the door and
 * the letters. Nothing private is on any of them; `held` says what was kept off. */
import { capital, count, list, longDay, shortDay, PLATES, tableName } from "./plan.js";
import { sitting } from "./reading.js";

const KINDS = ["lamb", "trout", "squash", "child", "baby", "unknown"];
/** Whether nobody has said what somebody eats. */
export const guessing = ({ guess, plate, note }) =>
  Boolean(guess) || !PLATES[plate] || Boolean(note?.endsWith("?"));
/** The plates table by table, and who can't eat what. */
export function kitchen(reading) {
  const { out, where, guests, tables, value, rules } = reading;
  const tally = (some) =>
    Object.fromEntries(
      KINDS.map((kind) => [
        kind,
        some.filter(({ plate }) => (PLATES[plate] ? plate : "unknown") === kind).length,
      ]),
    );
  const rows = tables.map((table) => {
    const own = sitting(out, where, table.id)
      .filter(({ guest }) => guest)
      .map(({ guest }) => out.guests.get(guest));
    return {
      table,
      name: capital(tableName(table)),
      own,
      plates: tally(own),
      guessed: tally(own.filter(guessing)),
      high: own.filter(({ chair }) => chair === "high").length,
      highWho: own.filter(({ chair }) => chair === "high"),
      boosterWho: own.filter(({ chair }) => chair === "booster"),
      wheel: own.filter(({ chair }) => chair === "wheelchair").length,
    };
  });
  const loose = guests.filter(({ id }) => !where.get(id));
  if (loose.length)
    rows.push({
      table: null,
      name: "No table yet",
      own: loose,
      plates: tally(loose),
      guessed: tally(loose.filter(guessing)),
      high: loose.filter(({ chair }) => chair === "high").length,
      highWho: loose.filter(({ chair }) => chair === "high"),
      boosterWho: loose.filter(({ chair }) => chair === "booster"),
      wheel: 0,
    });
  const total = tally(guests);
  return {
    rows,
    total,
    plates: guests.length - total.baby,
    high: guests.filter(({ chair }) => chair === "high").length,
    highWho: guests.filter(({ chair }) => chair === "high"),
    boosterWho: guests.filter(({ chair }) => chair === "booster"),
    wheel: guests.filter(({ chair }) => chair === "wheelchair").length,
    guessed: tally(guests.filter(guessing)),
    guesses: guests.filter(guessing),
    grave: guests.filter(({ care }) => care?.grave),
    held: rules.filter(
      ({ kind, struck, private: closed }) => kind === "note" && closed && !struck,
    ),
    value,
  };
}
const plateWords = (plates) =>
  list(
    KINDS.filter((kind) => plates[kind]).map((kind) =>
      kind === "baby"
        ? `${plates[kind]} who ${plates[kind] > 1 ? "bring" : "brings"} own food`
        : kind === "child"
          ? `${plates[kind]} child’s plate${plates[kind] > 1 ? "s" : ""}`
          : kind === "unknown"
            ? `${plates[kind]} not known`
            : `${plates[kind]} ${kind}`,
    ),
  );
/** What somebody eats and what they mustn't, as strongly as they said it. */
export const needs = (guest) =>
  [
    `${PLATES[guest.plate] ?? "plate not known"}${guessing(guest) ? " (a guess)" : ""}`,
    guest.note?.replace(/\?$/, " perhaps"),
  ]
    .filter(Boolean)
    .join(", ");
const inWords = ({ quote, says }) => `“${says ?? quote}”`;
/** The kitchen's list as a letter, which is what is copied and what is recorded as sent. */
export function kitchenLetter(reading) {
  const { wedding } = reading.value;
  const { rows, total, plates, grave, guesses, high, wheel } = kitchen(reading);
  const highCap = wedding.highChairs;
  const highNote =
    highCap && high > highCap
      ? `${capital(count(high, "high chair"))} needed (${wedding.at} has ${highCap}). `
      : high
        ? `${capital(count(high, "high chair"))}${highCap ? ` (within ${wedding.at}’s ${highCap})` : ""}. `
        : "";
  const at = (id) =>
    rows.find(({ own }) => own.some((guest) => guest.id === id)).name.toLowerCase();
  return [
    `Dear ${wedding.kitchen},`,
    `The plates for ${longDay(wedding.on)} at ${wedding.at}: ${plates} in all, ${plateWords({ ...total, baby: 0 })}. ${guesses.length ? `${capital(count(guesses.length, "of them is", "of them are"))} our guess, marked below. ` : ""}The squash is vegan and has to stay vegan, no butter.${wedding.kitchenNote ? ` ${wedding.kitchenNote}` : ""} ${highNote}${wheel ? `${capital(count(wheel, "wheelchair"))}, so one chair fewer at each of those places.` : ""}`,
    grave.length
      ? `These are dangerous:\n${grave.map((guest) => `  ${guest.name}, ${at(guest.id)}, ${needs(guest)}. In their words: ${inWords(guest.care)}`).join("\n")}`
      : "",
    ...rows.map(({ name, own, plates, high }) => {
      const marked = own.filter((guest) => guest.note || guessing(guest));
      return `${name}: ${plateWords(plates) || "nobody"}${high ? `, ${count(high, "high chair")}` : ""}.${marked.length ? `\n${marked.map((guest) => `  ${guest.name}: ${needs(guest)}`).join("\n")}` : ""}`;
    }),
    guesses.length
      ? `Guessed, and we’ll tell you as soon as we hear: ${list(guesses.map(({ name, plate }) => `${name} (${PLATES[plate] ?? "not known"})`))}.`
      : "",
    `Final numbers by ${shortDay(wedding.final)}.`,
    wedding.of,
  ]
    .filter(Boolean)
    .join("\n\n");
}
/** What a letter sent earlier no longer says. */
export function changedLines(sent, now) {
  const was = new Set(sent.split(/\n+/).map((line) => line.trim()));
  return now
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line && !was.has(line));
}

const surname = ({ name }) =>
  name.includes("’s guest") ? name : name.split(" ").slice(1).join(" ") || name;
/** Everybody by surname with their table, for the board at the door. */
export function doorPlan({ guests, out, where }) {
  return guests
    .map((guest) => ({
      id: guest.id,
      first: guest.name.split(" ")[0],
      last: surname(guest),
      plain: guest.name,
      table: where.get(guest.id)
        ? out.tables.get(out.chairs.get(where.get(guest.id)).table)
        : null,
    }))
    .sort(
      (a, b) =>
        a.last.localeCompare(b.last, "en") || a.first.localeCompare(b.first, "en"),
    );
}

/** A first letter to somebody who hasn't answered, for the two of them to change. */
export function askLetter(guest, value) {
  if (guest.ask) return guest.ask;
  const first = guest.name.split(" ")[0];
  const by = shortDay(value.wedding.final);
  return `Dear ${first},\n\nWe’re doing the tables this week and yours is still in pencil. Can you come on 23 January? And would you like lamb, trout or squash?\n\nThe kitchen needs to know by ${by}. A yes or a no is plenty.\n\nNoemi and Tobias`;
}
