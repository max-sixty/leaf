/* Reads a rule said in plain words ("keep Carol away from Bob", "Opa near the door", "the
 * two Marias at one table") into one the plan can be held to. */
import { fold } from "./plan.js";

const PLACE_WORDS = [
  ["door", /\b(doors?|entrance|exit|way out)\b/],
  ["floor", /\b(dance ?floor|dancing|dancefloor)\b/],
  ["band", /\b(band|music|stage|drums?|speakers?|loud)\b/],
  ["kitchen", /\b(kitchen|food)\b/],
  ["stove", /\b(stove|fire|warm|heater)\b/],
];
const NOT =
  /\b(not|never|no|nowhere|away|far|apart|separate|separated|different|except|without|avoid|avoids|opposite|other (side|end)|hates?|argues?|fell out|fallen out|split up|anywhere but|keep .* from|[a-z]+nt (sit|be|get|speak|talk|put|want|like|go|have|stand)|(is|are|was|were|do|does|did|should|would|could|must|can|ca|wo|need)nt)\b/;
const OWN =
  /\b(with|together|same|next|beside|side by side|by|near|close|at|on|to|sits?|seat|put|keep|wants?|needs?|likes?|loves?|prefers?|knows?|should|must|can|will|is|are|has|have|make)\b/;
const escape = (words) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What was typed in a field that starts “Not with…”. A name, a place or anybody else goes on
 *  from the field's words, and so does “with …”; a wish with words of its own stands alone. */
export function afterNotWith(text) {
  const words = fold(text).trim();
  if (/^with\b/.test(words)) return `not ${text.trim()}`;
  return NOT.test(words) || OWN.test(words) ? text.trim() : `not with ${text.trim()}`;
}

/** `{ kind, …, doubts }`, or null where the words name nobody, or nothing to do. `picks`
 *  settles a name that fits several people: a map from the name to a guest's id. A whole
 *  family kept apart leaves out those who are `together` by another rule. */
export function understand(text, guests, tables, picks = {}, together = new Set()) {
  let words = ` ${fold(text).replace(/[.,;!?]/g, " ")} `;
  if (!words.trim()) return null;
  const found = [];
  const doubts = [];
  const take = (pattern, ids, doubt) => {
    for (const match of words.matchAll(
      new RegExp(`(?<![a-z])${pattern}(?![a-z])`, "g"),
    )) {
      found.push({ at: match.index, ids });
      if (doubt) doubts.push(doubt);
    }
    words = words.replace(new RegExp(`(?<![a-z])${pattern}(?![a-z])`, "g"), (all) =>
      "#".repeat(all.length),
    );
  };
  const group = (of) => Map.groupBy(guests, (guest) => fold(of(guest)));
  const last = ({ name }) => name.split(" ").slice(1).join(" ") || name;
  const first = ({ name }) => name.split(" ")[0];
  for (const guest of [...guests].sort((a, b) => b.name.length - a.name.length))
    take(escape(fold(guest.name)), [guest.id]);
  for (const guest of guests)
    if (guest.call.includes(" "))
      take(escape(fold(guest.call).replace(/\.$/, "")), [guest.id]);
  for (const [name, some] of group(last))
    if (name.length > 2)
      take(
        `(?:the )?${escape(name)}s`,
        some.map(({ id }) => id),
      );
  for (const [name, some] of group(first))
    if (some.length > 1)
      take(
        `(?:the )?(?:two |three )?${escape(name)}s`,
        some.map(({ id }) => id),
      );
  for (const [name, some] of group(first)) {
    if (name.length < 2) continue;
    const pick = some.find(({ id }) => id === picks[name]) ?? some[0];
    take(
      escape(name),
      [pick.id],
      some.length > 1
        ? { word: name, picked: pick.id, or: some.map(({ id }) => id) }
        : null,
    );
  }
  for (const title of ["grandpa", "opa", "nonna", "avo"]) {
    const guest = guests.find(({ call }) => fold(call).startsWith(`${title} `));
    if (guest) take(title, [guest.id]);
  }
  for (const [name, some] of group(last)) {
    if (name.length < 3) continue;
    const pick = some.find(({ id }) => id === picks[name]) ?? some[0];
    take(
      escape(name),
      [pick.id],
      some.length > 1
        ? { word: name, picked: pick.id, or: some.map(({ id }) => id) }
        : null,
    );
  }
  found.sort((a, b) => a.at - b.at);
  const who = [...new Set(found.flatMap(({ ids }) => ids))];
  if (!who.length) return null;
  const told = (reading) => ({ ...reading, doubts });

  const not = NOT.test(words);
  const place = PLACE_WORDS.find(([, pattern]) => pattern.test(words))?.[0];
  if (place) return told({ kind: not ? "far" : "near", who, place });
  const at =
    words.match(/\btable (\d+)\b/) ??
    (/\blong table\b/.test(words) ? ["", "long"] : null);
  if (at && !not) {
    const table = tables.find(
      ({ id, number }) => id === at[1] || String(number) === at[1],
    );
    if (table)
      return told({
        kind: "at",
        who,
        table: table.id,
        tableName: table.long ? "the long table" : `table ${table.number}`,
      });
  }
  if (who.length < 2) return null;
  const beside = /\b(next to|beside|side by side|by|near|elbow)\b/.test(words);
  if (not) {
    const parts = found.length > 1 ? found.map(({ ids }) => ids) : null;
    // Several of one name, kept apart: each household from the others.
    const groups = parts
      ? parts.length === 2 || !/\b(apart|separate|different)\b/.test(words)
        ? [parts[0], [...new Set(parts.slice(1).flat())]]
        : parts
      : [
          ...Map.groupBy(
            who.filter((id) => who.length < 6 || !together.has(id)),
            (id) => guests.find((guest) => guest.id === id).party,
          ).values(),
        ];
    const clean = groups
      .map((ids, n) =>
        ids.filter((id) => !groups.slice(0, n).some((other) => other.includes(id))),
      )
      .filter(({ length }) => length);
    if (clean.length < 2) return null;
    return told(
      clean.length === 2
        ? {
            kind: beside && /\b(next to|beside)\b/.test(words) ? "notbeside" : "apart",
            a: clean[0],
            b: clean[1],
          }
        : { kind: "apart", groups: clean },
    );
  }
  // Two names alone, or words not known here, are no wish to seat them together.
  if (
    !beside &&
    !/\b(with|together|same|one table|join|joins|also|company)\b/.test(words)
  )
    return null;
  return told(
    beside && who.length === 2 ? { kind: "beside", who } : { kind: "same", who },
  );
}
