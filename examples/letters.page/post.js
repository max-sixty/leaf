/* What the letters say, worked out with no page in sight: the habits and silences of a
 * correspondence, where its moments stand on the line, and the reply as its points, the
 * reader's answers and their own edits leave it. */

export const DAY = 86400000;
const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const WEEKDAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");

// The data write local times with no zone, so every reading here is in one clock.
export const time = (at) => Date.parse(`${at.length > 10 ? at : `${at}T12:00`}Z`);
const parts = (at) => new Date(time(at));
export const longDate = (at) => {
  const date = parts(at);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
};
export const weekday = (at) => WEEKDAYS[parts(at).getUTCDay()];
export const dayAndMonth = (at) => {
  const date = parts(at);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};
export const clock = (at) => {
  const [hours, minutes] = at.slice(11, 16).split(":").map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "am" : "pm"}`;
};

export const counted = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A stable key for a message left in the mailbox, so removing another row never shifts it.
export const mailId = (name, subject) =>
  `${name} ${subject}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

// A stretch of time as somebody would say it.
export function stretch(ms) {
  const days = Math.round(ms / DAY);
  if (days < 1) return "the same day";
  if (days < 14) return counted(days, "day");
  if (days < 60) return counted(Math.round(days / 7), "week");
  const months = Math.round(days / 30.44);
  if (months < 24) return counted(months, "month");
  const years = Math.floor(months / 12);
  return months % 12 >= 6 ? `${years}½ years` : counted(years, "year");
}

const words = (text) => text.split(/\s+/).filter(Boolean).length;
const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};
const roughly = (n) =>
  n < 20 ? Math.max(5, Math.round(n / 5) * 5) : Math.round(n / 10) * 10;

// How long one of them took each time to write back after the other's last letter.
const waits = (letters, who) =>
  letters.flatMap(({ kind, at }, index) => {
    const before = letters[index - 1];
    return before && kind === who && before.kind !== who
      ? [time(at) - time(before.at)]
      : [];
  });

const greeted = (body) => {
  const first = body.split("\n")[0];
  const match = first.match(
    /^((?:My dear|Dear|Hi|Hello|Morning) [^,!.:]{2,30}|Ines)(?=[,!]|$)/,
  );
  return match?.[1] ?? null;
};
const commonest = (list) => {
  const counts = new Map();
  for (const each of list) if (each) counts.set(each, (counts.get(each) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

function habits(letter) {
  const letters = letter.messages.filter(
    ({ kind }) => kind === "them" || kind === "you",
  );
  const theirs = letters.filter(({ kind }) => kind === "them");
  const answered = (who) => {
    const list = waits(letters, who);
    return list.length ? stretch(median(list)) : null;
  };
  return {
    greets: commonest(theirs.slice(-8).map(({ body }) => greeted(body))),
    words: roughly(median(theirs.slice(-8).map(({ body }) => words(body)))),
    theirs: answered("them"),
    yours: answered("you"),
    // Their letters since the reader last wrote, today's among them.
    unanswered: (() => {
      const last = letters.findLastIndex(({ kind }) => kind === "you");
      return letters.slice(last + 1).length;
    })(),
  };
}

// Each date they gave for a piece of work beside the day it came.
function slips(messages) {
  const list = [];
  for (const { came, at } of messages)
    if (came) {
      const promised = messages.find(({ due }) => due?.[0] === came);
      list.push({
        due: promised.due[1],
        came: at.slice(0, 10),
        late: Math.round((time(at.slice(0, 10)) - time(promised.due[1])) / DAY),
      });
    }
  return list;
}

const SILENCE = 100 * DAY;

export function prepare(post) {
  today = time(post.today);
  closedPeriods = (post.closed ?? []).map((each) => ({
    from: time(each.from),
    to: time(each.to),
    note: each.note,
  }));
  const letters = post.letters.map((letter) => {
    const { messages } = letter;
    const silences = [];
    messages.forEach((message, at) => {
      const before = messages[at - 1];
      if (!before) return;
      const from = time(before.at);
      const to = time(message.at);
      if (to - from < SILENCE) return;
      // A silence belongs to whoever was last written to.
      const last = messages
        .slice(0, at)
        .findLast(({ kind }) => kind === "them" || kind === "you");
      silences.push({ from, to, whose: last?.kind === "them" ? "you" : "them" });
    });
    silences.sort((a, b) => b.to - b.from - (a.to - a.from));
    return {
      they: ["they", "them", "their"],
      ...letter,
      today: messages.at(-1),
      byId: new Map(messages.map((message) => [message.id, message])),
      counts: Object.fromEntries(
        ["them", "you", "call", "met"].map((kind) => [
          kind,
          messages.filter((message) => message.kind === kind).length,
        ]),
      ),
      // The four longest, since naming every one would say no more than the line does.
      silences: silences.slice(0, 4),
      habits: habits(letter),
      slips: slips(messages),
      points: inReadingOrder(letter),
      // As the agent wrote them, what matters most first.
      weighed: letter.points,
    };
  });
  return {
    ...post,
    letters,
    byId: new Map(letters.map((letter) => [letter.id, letter])),
    // One scale for every line in the list, so their lengths compare.
    since: Math.min(...letters.map(({ messages }) => time(messages[0].at))),
    now: time(post.today),
  };
}

// When a point's first sentence was written, or its news came out.
export function momentOf(letter, point) {
  const line = point.lines?.[0];
  return line
    ? time(letter.messages.find(({ id }) => id === line.message).at)
    : time(point.when);
}

// The points in the order today's letter comes to them, then those it says nothing of.
function inReadingOrder(letter) {
  const today = letter.messages.at(-1);
  const place = (point) => {
    const said = [...(point.lines ?? []), point.today].find(
      (line) => line?.message === today.id,
    );
    return said ? today.body.indexOf(said.quote) : 1e9 + momentOf(letter, point) / DAY;
  };
  return [...letter.points].sort((a, b) => place(a) - place(b));
}

// ---- What the reader has settled -----------------------------------------------------

const units = (state, verb) => state?.[verb]?.units ?? {};
export const detailOf = (state, verb, unit) => units(state, verb)[unit]?.detail;
export const pointKey = (letter, point) => `${letter.id}/${point.id}`;

// A fact as it now stands. What the two of them settled on is one too, under the point's id.
export const factOf = (letter, state, key) =>
  detailOf(state, "correct", `${letter.id}/${key}`)?.value ??
  letter.facts[key] ??
  detailOf(state, "answer", `${letter.id}/${key}`)?.value ??
  "";
/* Words with their facts put in. A fact somebody typed keeps its own words, so "after
 * Easter" takes no "by", and "£195 each" brings its own "each". */
export const fill = (letter, state, text, over = {}) =>
  text.replace(/(\bby )?\{(\w+)\}( \w+\b)?/g, (_, by = "", key, next = "") => {
    const fact = over[key] ?? factOf(letter, state, key);
    const loose = by && isWhen(letter.facts[key] ?? "") && fact && dayIn(fact) === null;
    return `${loose ? "" : by}${fact}${next && fact.endsWith(next) ? "" : next}`;
  });

export const answerOf = (letter, state, point) =>
  detailOf(state, "answer", pointKey(letter, point))?.is ?? point.lean;
export const answered = (letter, state, point) =>
  Boolean(detailOf(state, "answer", pointKey(letter, point)));

// Settled between the two of them, but the reader hasn't said at what.
export const unsaid = (letter, state, point) =>
  Boolean(point.ask) &&
  answerOf(letter, state, point) === "settled" &&
  !factOf(letter, state, point.id);

// Red stands on what nobody has settled: a promise until it is done or dropped, and two
// sentences or a piece of news until the reader has said which. Handing over settles all.
export const open = (letter, state, point) => {
  if (detailOf(state, "hand", letter.id)) return false;
  if (!point.answers.length) return false;
  if (unsaid(letter, state, point)) return true;
  if (point.kind === "news")
    return point.sure !== "certain" && !answered(letter, state, point);
  return !answered(letter, state, point) || answerOf(letter, state, point) === "owed";
};

// ---- The reply -----------------------------------------------------------------------

export const PARAGRAPH = "\n\n";

/* The reply as paragraphs, each under the key its own edits are kept by: a point's for
 * the answer it now has, so changing the answer and back keeps what was typed. */
export function replyOf(letter, state, edits) {
  const written = edits ?? detailOf(state, "write", letter.id)?.parts ?? {};
  const reply = letter.drafted_reply.map((source, at) => {
    let key = String(at);
    let text = source;
    let wanted = true;
    let point = null;
    if (source.startsWith("@")) {
      point = letter.points.find(({ id }) => `@${id}` === source);
      const answer = answerOf(letter, state, point);
      key = `${point.id}:${answer}`;
      text = unsaid(letter, state, point) ? null : (point.say[answer] ?? null);
      wanted =
        text !== null &&
        (detailOf(state, "mention", pointKey(letter, point))?.in ?? !point.quiet);
    }
    const edit = written[key];
    const filled = text === null ? "" : fill(letter, state, edit?.text ?? text);
    const on = wanted && (filled !== "" || Boolean(edit?.sep));
    const part = {
      key,
      point,
      source: text,
      edited: edit !== undefined,
      text: filled,
      sep: edit?.sep ?? (at === 0 ? "" : PARAGRAPH),
      on,
      wanted,
      // What stood here before the reader cleared it.
      was: edit?.was,
      available: text !== null,
    };
    return part;
  });
  // Sentences of theirs that the reader has said are nothing for the calendar.
  reply.skip = written.skip?.list ?? [];
  return reply;
}

export const replyText = (reply) =>
  reply
    .filter(({ on }) => on)
    .map(({ sep, text }) => sep + text)
    .join("");

/* The reader's edits once the field reads `now`: the change is the stretch between the
 * common start and end, and it goes to the paragraph it starts in. One that runs across
 * paragraphs joins them into the first. */
export function edited(reply, now) {
  const before = replyText(reply);
  let start = 0;
  const most = Math.min(before.length, now.length);
  while (start < most && before[start] === now[start]) start++;
  let end = before.length;
  let tail = now.length;
  while (end > start && tail > start && before[end - 1] === now[tail - 1]) {
    end--;
    tail--;
  }
  const typed = now.slice(start, tail);
  const shown = [];
  let place = 0;
  for (const part of reply) {
    if (!part.on) continue;
    const from = place + part.sep.length;
    place = from + part.text.length;
    shown.push({ ...part, at: from - part.sep.length, from, to: place });
  }
  if (!shown.length) return {};
  const first = Math.max(
    0,
    shown.findLastIndex(({ from }) => from <= start),
  );
  const last = Math.max(
    first,
    shown.findIndex(({ to }) => to >= end),
  );
  const changed = {};
  const head = shown[first];
  const foot = shown[last];
  const text = before.slice(head.from, start) + typed;
  if (last > first && end <= foot.from) {
    changed[head.key] = { text, sep: head.sep };
    changed[foot.key] = { text: foot.text, sep: before.slice(end, foot.from) };
  } else {
    changed[head.key] = { text: text + before.slice(end, foot.to), sep: head.sep };
    if (last > first) changed[foot.key] = { text: "", sep: "" };
  }
  for (const part of shown.slice(first + 1, last))
    changed[part.key] = { text: "", sep: "" };
  return changed;
}

/* The reply once its field reads `now`, as edits over `parts`. Where a paragraph that had
 * been cleared stands in it again, whole, as after Undo or a cut and a paste, it is that
 * paragraph again; otherwise the change goes where `edited` puts it. Whatever else, the
 * edits read as `now`, so the field never refuses a word. */
export function rewritten(letter, state, reply, parts, now) {
  const kept = (part, text) => keepFacts(letter, state, part.source, text);
  const reads = (next) => replyText(replyOf(letter, state, next)) === now;
  const cleared = (part) => ({
    text: "",
    sep: "",
    was: part.edited && part.text ? kept(part, part.text) : part.was,
  });
  const next = { ...parts };
  const back = put();
  if (back && reads(back)) return back;
  const changed = edited(reply, now);
  for (const part of reply)
    if (changed[part.key]) {
      const { text, sep } = changed[part.key];
      next[part.key] = text || sep ? { text: kept(part, text), sep } : cleared(part);
    }
  if (reads(next)) return next;
  const all = { ...parts };
  for (const part of reply) if (part.wanted) all[part.key] = cleared(part);
  all[reply[0].key] = { ...all[reply[0].key], text: now, sep: "" };
  return all;

  function put() {
    const off = reply.filter((part) => part.wanted && !part.on);
    if (!off.length || !now) return null;
    const placed = { ...parts };
    let from = 0;
    let last = null;
    let found = false;
    for (const part of reply) {
      if (!part.wanted) continue;
      const texts = [part.text, part.was, part.source]
        .filter(Boolean)
        .map((text) => fill(letter, state, text));
      const at = texts
        .map((text) => [lineAt(now, text, from), text])
        .find(([i]) => i >= 0);
      if (!at) {
        placed[part.key] = cleared(part);
        continue;
      }
      const gap = now.slice(from, at[0]);
      const typed = gap.trimEnd();
      if (last) last.text += typed;
      placed[part.key] = {
        text: (last ? "" : gap) + at[1],
        sep: last ? gap.slice(typed.length) : "",
      };
      last = placed[part.key];
      from = at[0] + at[1].length;
      found ||= off.includes(part);
    }
    if (!found) return null;
    last.text += now.slice(from);
    for (const part of reply) {
      const each = placed[part.key];
      if (!part.wanted || !each.text) continue;
      each.text = kept(part, each.text);
      // The draft as it was is no edit of theirs.
      if (
        each.text === part.source &&
        each.sep === (part === reply[0] ? "" : PARAGRAPH)
      )
        delete placed[part.key];
    }
    return placed;
  }
}
// Where `text` stands in `words` on lines of its own, from `from` on.
function lineAt(words, text, from) {
  for (let at = words.indexOf(text, from); at >= 0; at = words.indexOf(text, at + 1)) {
    const end = at + text.length;
    if (
      (!at || words[at - 1] === "\n") &&
      (end === words.length || words[end] === "\n")
    )
      return at;
  }
  return -1;
}

// An edited paragraph keeps the facts it had as facts, so a later correction reaches it.
export function keepFacts(letter, state, source, text) {
  let kept = text;
  for (const [, key] of (source ?? "").matchAll(/\{(\w+)\}/g)) {
    const fact = factOf(letter, state, key);
    if (fact) kept = kept.replaceAll(fact, `{${key}}`);
  }
  return kept;
}

const sentences = (text) => text.split(/(?<=[.!?][”’)]?)\s+/).filter(Boolean);
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* What the reader's own writing does to the dates. Where they put another date in the
 * place of one the draft offered and left the sentence round it, the new one stands for it
 * everywhere (`over`). Any other sentence of theirs that names a day to come goes into the
 * calendar in their own words (`quoted`), since only they know what it promises, and they
 * can leave it out. One that puts something off to no day is `vague`. A date that the reply
 * no longer gives is null in `over`, and `lost` where nothing else names a day for it. */
export function retyped(letter, state, reply) {
  const over = {};
  const quoted = [];
  const vague = [];
  const lost = [];
  for (const { on, source, text, edited, point } of reply) {
    if (!on || !source || !edited) continue;
    const drafted = sentences(source);
    const known = drafted.map((sentence) => fill(letter, state, sentence));
    let theirs = sentences(text).filter((sentence) => !known.includes(sentence));
    drafted.forEach((sentence, at) => {
      const key = sentence.match(/\{(\w+)\}/)?.[1];
      if (!key || text.includes(known[at]) || !isWhen(factOf(letter, state, key)))
        return;
      const [before, after] = sentence
        .split(`{${key}}`)
        .map((side) => escaped(fill(letter, state, side)));
      const shape = new RegExp(`^${before}(.+?)${after}$`);
      const same = theirs.find((each) => isWhen(asWhen(each.match(shape)?.[1] ?? "")));
      over[key] = same ? same.match(shape)[1] : null;
      theirs = theirs.filter((each) => each !== same);
    });
    for (const sentence of theirs)
      if (!reply.skip?.includes(sentence))
        for (const day of daysIn(sentence))
          quoted.push({ sentence, day, point: point?.id });
    vague.push(
      ...theirs.filter(
        (each) =>
          LATER.test(each) && !daysIn(each).length && !reply.skip?.includes(each),
      ),
    );
    for (const [, key] of source.matchAll(/\{(\w+)\}/g))
      if (over[key] === null && !theirs.some((each) => daysIn(each).length))
        lost.push(key);
  }
  return { over, quoted, vague, lost };
}

/* What a letter puts in the reader's calendar. A date stands only once somebody has been
 * told it, so one that the reply offers goes with the reply, or with the paragraph that
 * offers it. An entry that is the reader's `own`, such as a call to make, stands anyway. */
export function planOf(letter, state, reply, sends = true) {
  const { over, quoted } = retyped(letter, state, reply);
  const entries = letter.points
    .map((point) => {
      const is = answerOf(letter, state, point);
      const value = is === "settled" ? factOf(letter, state, point.id) : "";
      return {
        // Whatever they settled on that has a day to it.
        entry:
          point.cal?.[is] ??
          (dayIn(value) === null
            ? null
            : { what: point.what ?? point.head, on: value, own: true }),
        told: reply.some((part) => part.point === point && part.on),
        point: point.id,
      };
    })
    .concat({
      entry: letter.calendar,
      told: reply.some((part) => part.on && part.source?.includes(letter.calendar?.on)),
    });
  const plans = entries.flatMap(({ entry, told, point }) => {
    if (!entry || (!entry.own && !(sends && told))) return [];
    const keys = [...entry.on.matchAll(/\{(\w+)\}/g)].map(([, key]) => key);
    if (keys.some((key) => over[key] === null)) return [];
    const when = fill(letter, state, entry.on, over);
    const on = asDay(when);
    const what = fill(letter, state, entry.what, over);
    const at = (on !== when && timeIn(when)) || entry.at || "";
    return [
      {
        date: isoOf(on),
        on,
        at,
        what,
        ...(keys.length === 1 && entry.on === `{${keys[0]}}` && { fact: keys[0] }),
        ...(point && { point: entry.for ?? point }),
      },
    ];
  });
  const said = sends ? quoted : [];
  return [
    ...plans,
    ...said.map(({ sentence, day, point }) => ({
      date: isoOf(day),
      on: day,
      at: "",
      what: `To ${letter.short}: “${sentence}”`,
      ...(point && { point }),
    })),
  ];
}

/* A danger the reader was told of, until a letter that puts it right has been handed over:
 * whatever they answer or leave out before that, and after a letter that doesn't. */
export const inDanger = (letter, state, point) => {
  if (!point.careful) return false;
  const how = detailOf(state, "hand", letter.id)?.how;
  return (
    !how || how === "none" || !putRight(letter, state, point, replyOf(letter, state))
  );
};
const putRight = (letter, state, point, reply) => {
  const is = answerOf(letter, state, point);
  const safe = point.answers.find(([key]) => key === point.safe)?.[1];
  return (
    reply.some((part) => part.on && part.point === point) &&
    (is === point.safe ||
      (is === "settled" && factOf(letter, state, point.id) === safe))
  );
};
export const warningsOf = (letter, state, reply, sends = true) =>
  letter.points
    .filter(
      (point) => point.careful && !(sends && putRight(letter, state, point, reply)),
    )
    .map(({ warn }) => warn);
const unsaidOf = (letter, state) =>
  letter.points
    .filter((point) => unsaid(letter, state, point))
    .map((point) => `${fill(letter, state, point.head)}: settled, but on what?`);

/* What doesn't hold up in a letter as it stands: a date nobody can keep, one past what it
 * was wanted for, and a point settled on nobody knows what. */
export function doubtsOf(letter, state, reply, also, sends = true) {
  if (!sends)
    return [...warningsOf(letter, state, reply, false), ...unsaidOf(letter, state)];
  const { over, vague, lost } = retyped(letter, state, reply);
  const now = (key) => over[key] ?? factOf(letter, state, key);
  const shown = reply.filter(({ on }) => on);
  const text = [replyText(reply), also?.text ?? ""].join("\n");
  const used = Object.keys(letter.facts).filter(
    (key) =>
      isWhen(letter.facts[key]) &&
      over[key] !== null &&
      shown.some(({ source }) => source?.includes(`{${key}}`)),
  );
  const late = (letter.limits ?? []).flatMap(({ fact, by, from, or }) => {
    const day = used.includes(fact) ? dayIn(now(fact)) : null;
    return day !== null && ((by && day > dayIn(by)) || (from && day < dayIn(from)))
      ? [or]
      : [];
  });
  const shut = (words) => {
    const when = dayIn(words);
    if (when === null) return [];
    const dayStart = Math.floor(when / DAY) * DAY;
    const dayEnd = dayStart + DAY - 1;
    return closedPeriods
      .filter(({ from, to }) => dayEnd >= from && dayStart <= to)
      .map(({ note }) => note);
  };
  return [
    ...new Set([
      ...warningsOf(letter, state, reply),
      ...misdated(text),
      ...used.flatMap((key) => [...doubt(now(key)), ...shut(now(key))]),
      ...late,
      ...vague.map((sentence) => `No day in the calendar for “${sentence}”`),
      ...[
        ...letter.points.map((point) => point.cal?.[answerOf(letter, state, point)]),
        letter.calendar,
      ]
        .filter((entry) => lost.some((key) => entry?.on === `{${key}}`))
        .map((entry) => `${fill(letter, state, entry.what)}: your reply names no day.`),
      // A day they settled on, or a point that was about days settled on something else.
      ...letter.points.flatMap((point) => {
        const value =
          point.ask && answerOf(letter, state, point) === "settled" && now(point.id);
        const days = point.answers.some(([, label]) => dayIn(label) !== null);
        return value && (days || dayIn(value) !== null) ? doubt(value) : [];
      }),
      ...unsaidOf(letter, state),
      ...(also && !also.text.trim()
        ? [`There is no letter to ${letter.also.name}.`]
        : []),
      ...(also?.stale
        ? [`The letter to ${letter.also.name} was written for another answer.`]
        : []),
      ...(also
        ? Object.keys(over)
            .filter(
              (key) => over[key] === null && letter.also.text.includes(`{${key}}`),
            )
            .map(
              (key) =>
                `The letter to ${letter.also.name} says ${factOf(letter, state, key)}.`,
            )
        : []),
    ]),
  ];
}

/* The letter to somebody else that goes with the reply, while the reply speaks of it. Its
 * paragraphs may hang on a point's answer. The reader's own version stands whatever they
 * answer, and is `stale` once the answers it was written for have changed. */
export function alsoOf(letter, state, parts, reply) {
  const { also } = letter;
  if (!also || !reply.some(({ key, on }) => on && key === also.with)) return null;
  const { over } = retyped(letter, state, reply);
  const drafted = (also.if ?? []).reduce((text, { is, paragraph }) => {
    const [id, answer] = is.split(":");
    const point = letter.points.find((each) => each.id === id);
    return answerOf(letter, state, point) === answer
      ? text
      : text.replace(`${paragraph}\n\n`, "");
  }, also.text);
  const own = parts.also;
  return {
    source: drafted,
    text: fill(letter, state, own?.text ?? drafted, over),
    stale: Boolean(own && own.from !== drafted),
  };
}

/* Promises still owed that nobody is being given a date for. */
export const owingOf = (letter, state, reply, sends = true) =>
  letter.points.flatMap((point) => {
    if (point.kind !== "yours" || answerOf(letter, state, point) !== "owed") return [];
    const entry = point.cal?.owed;
    return planOf(letter, state, reply, sends).some((plan) => plan.point === point.id)
      ? []
      : [fill(letter, state, entry?.what ?? point.what ?? point.head)];
  });

// What the other owes or will do is watched for whatever is sent; an answer only once asked.
export const watchOf = (letter, state, reply, sends = true) =>
  letter.points.flatMap((point) => {
    const words = point.watch?.[answerOf(letter, state, point)];
    const asked = sends && reply.some((part) => part.point === point && part.on);
    return words && (asked || point.kind === "theirs" || point.kind === "pattern")
      ? [fill(letter, state, words)]
      : [];
  });

// The reader's own sentence says its day itself.
export const sayPlan = ({ on, at, what }) =>
  what.endsWith("”")
    ? what
    : `${what}${on || at ? ": " : ""}${[on, at.replace(" ", "\u00a0")].filter(Boolean).join(", ")}`;

/* Everything in the reader's calendar: what was there, what the letters handed over put
 * there, and what the rest will as they stand. */
export function diaryOf(post, state, replyFor) {
  return [
    ...(post.diary ?? []).map((entry) => ({
      ...entry,
      date: isoOf(entry.on),
      was: true,
    })),
    ...post.letters.flatMap((letter) => {
      const hand = detailOf(state, "hand", letter.id);
      const plans = hand ? hand.calendar : planOf(letter, state, replyFor(letter));
      return plans.map((plan) => ({ ...plan, letter: letter.id }));
    }),
  ];
}

// ---- What the reader wrote in a paragraph --------------------------------------------

const alike = (one, other) => {
  const bag = new Set(other.toLowerCase().match(/[\p{L}\d]+/gu));
  const each = one.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  return (
    each.length > 0 && each.filter((word) => bag.has(word)).length / each.length > 0.6
  );
};
// Their own sentences in an edited paragraph: those they added, and those they altered.
const ownIn = (letter, state, source, text) => {
  const first = sentences(fill(letter, state, source ?? ""));
  return sentences(fill(letter, state, text))
    .filter((sentence) => !first.includes(sentence))
    .map((sentence) => ({
      sentence,
      altered: first.some((each) => alike(sentence, each)),
    }));
};

/* The paragraph a point gets for its new answer when the reader had added to the old one:
 * what they added goes along, since it was theirs and not the answer's. */
export function carried(letter, state, parts, point, is) {
  const edit = parts[`${point.id}:${answerOf(letter, state, point)}`];
  if (!edit || point.say[is] === undefined || point.say[is] === null) return null;
  const old = point.say[answerOf(letter, state, point)];
  const now = parts[`${point.id}:${is}`]?.text ?? point.say[is];
  const added = ownIn(letter, state, old, edit.text)
    .filter(({ sentence, altered }) => !altered && !now.includes(sentence))
    .map(({ sentence }) => sentence);
  return added.length ? { text: [now, ...added].join(" "), sep: edit.sep } : null;
}

// Sentences of theirs that went with an answer they have since changed.
export function leftBehind(letter, state, parts, reply) {
  const text = replyText(reply);
  const own = letter.points.flatMap((point) => {
    const now = answerOf(letter, state, point);
    return Object.entries(parts)
      .filter(([key]) => key.startsWith(`${point.id}:`) && key !== `${point.id}:${now}`)
      .flatMap(([key, edit]) =>
        ownIn(letter, state, point.say[key.split(":")[1]], edit.text),
      )
      .map(({ sentence }) => sentence);
  });
  return [...new Set(own)].filter((sentence) => !text.includes(sentence));
}

// ---- Dates as people write them ------------------------------------------------------

// Put together from its letters, since the repository's spelling hook rewrites it.
const ORDINAL = ["st", "n" + "d", "rd", "th"].join("|");
const cutShort = (name) => name.slice(0, 3).toLowerCase();
const DAYS =
  "mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const NAMES = MONTHS.map((month) => `${cutShort(month)}(?:${month.slice(3)})?`)
  .join("|")
  .replace("sep(?:", "sept?(?:");
const DATE = new RegExp(
  `(?:\\b(${DAYS}),? (?:the )?)?\\b(\\d{1,2})(?:${ORDINAL})?(?: of)? ?(${NAMES})\\b`,
  "gi",
);
const monthOf = (name) =>
  MONTHS.findIndex((month) => cutShort(month) === cutShort(name));
const weekdayOf = (name) =>
  WEEKDAYS.findIndex((day) => cutShort(day) === cutShort(name));
let today = 0;
let closedPeriods = [];
// The next day of that name after today's date, since these are all plans.
const planned = (day, month) => {
  const year = new Date(today).getUTCFullYear();
  const at = (which) => Date.UTC(which, month, day, 12);
  const when = at(year) < today - 90 * DAY ? at(year + 1) : at(year);
  return new Date(when).getUTCMonth() === month ? when : null;
};
const spelled = (when) => {
  const date = new Date(when);
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};
const coming = (day) => {
  const from = Math.floor(today / DAY) * DAY + DAY / 2;
  return from + ((day - new Date(today).getUTCDay() + 7) % 7 || 7) * DAY;
};

// The day that words name, however shortly somebody writes it: 15 Jan, 15/1, Jan 15, the
// 15th, Friday.
export function dayIn(words) {
  const [found] = words.matchAll(DATE);
  if (found) return planned(Number(found[2]), monthOf(found[3]));
  const turned = words.match(new RegExp(`\\b(${NAMES}) (\\d{1,2})\\b`, "i"));
  if (turned) return planned(Number(turned[2]), monthOf(turned[1]));
  const short = words.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (short) return planned(Number(short[1]), Number(short[2]) - 1);
  const alone = words.match(new RegExp(`\\b(\\d{1,2})(?:${ORDINAL})\\b`, "i"));
  if (alone)
    for (let ahead = 1; ahead < 62; ahead++) {
      const when = Math.floor(today / DAY) * DAY + DAY / 2 + ahead * DAY;
      if (new Date(when).getUTCDate() === Number(alone[1])) return when;
    }
  if (/\btomorrow\b/i.test(words)) return Math.floor(today / DAY) * DAY + 1.5 * DAY;
  const named = words.match(new RegExp(`\\b(${DAYS})\\b`, "i"));
  return named ? coming(weekdayOf(named[1])) : null;
}
const TIME =
  /\b(?:(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)|(\d{1,2})[.:](\d{2})|(noon|midday))\b/i;
export const timeIn = (words) => {
  const found = words.match(TIME);
  if (!found) return "";
  const [, hour, minutes, half, clockHour, clockMinutes] = found;
  if (hour) return `${hour}${minutes ? `.${minutes}` : ""} ${half.toLowerCase()}`;
  return clockHour ? `${clockHour}.${clockMinutes}` : "noon";
};
/* A date written out in full. One whose weekday isn't the day it falls on stays as it was
 * written, since nobody can tell which of the two was meant. */
export const asDay = (words) => {
  const when = dayIn(words);
  return when === null || misdated(words).length ? words : spelled(when);
};
// The same with its time, where the words are a date and a time and nothing more.
export const asWhen = (words) => {
  const rest = words
    .replace(DATE, "")
    .replace(new RegExp(`\\b(${NAMES}) \\d{1,2}\\b|\\b(${DAYS})\\b`, "gi"), "")
    .replace(TIME, "")
    .replace(
      new RegExp(
        `\\b\\d{1,2}(?:/\\d{1,2}|${ORDINAL})|\\b(on|at|by|the|next)\\b|[\\s,.]`,
        "gi",
      ),
      "",
    );
  if (rest || dayIn(words) === null || misdated(words).length) return words;
  const time = timeIn(words);
  return `${asDay(words)}${time ? `, ${time}` : ""}`;
};
export const isWhen = (words) => dayIn(words) !== null && asWhen(words) === words;
export const isoOf = (words) => {
  const when = words && !doubt(words).length ? dayIn(words) : null;
  return when === null ? null : new Date(when).toISOString().slice(0, 10);
};
export const byDate = (list) =>
  [...list].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
// What puts a thing off without a day.
const LATER =
  /\b(next|this|later|coming) (week|weekend|month|year)|\bweekend\b|\b(soon|shortly)\b/i;
// The days still to come that a sentence names.
const daysIn = (sentence) => {
  const dated = [...sentence.matchAll(DATE)].map(([words]) => words);
  const named = sentence.match(new RegExp(`\\b(${WEEKDAYS.join("|")})\\b`, "g")) ?? [];
  const alone =
    sentence.match(
      new RegExp(`\\bthe \\d{1,2}(?:${ORDINAL})\\b|\\btomorrow\\b`, "gi"),
    ) ?? [];
  return [...new Set((dated.length ? dated : [...named, ...alone]).map(asDay))].filter(
    (day) => dayIn(day) === null || dayIn(day) >= today - DAY / 2,
  );
};
// Each date in the words whose weekday isn't the one it falls on, or that no month has.
export const misdated = (words) =>
  [...words.matchAll(DATE)].flatMap(([, named, day, name]) => {
    const month = MONTHS[monthOf(name)];
    const when = planned(Number(day), monthOf(name));
    if (when === null) return [`${month} has no ${day}`];
    const falls = new Date(when).getUTCDay();
    return named && weekdayOf(named) !== falls
      ? [`${day} ${month} is a ${WEEKDAYS[falls]}, not a ${WEEKDAYS[weekdayOf(named)]}`]
      : [];
  });
// What stands in the way of keeping a date.
export const doubt = (words) => {
  const wrong = misdated(words);
  if (wrong.length) return wrong;
  const when = dayIn(words);
  if (when === null) return [`“${words}” names no day`];
  return when < today - DAY / 2 ? [`${spelled(when)} has gone`] : [];
};

/* What somebody typed for a point, in the form its sides have: a bare number takes their £
 * or their unit. */
export function likeSides(labels, typed) {
  if (dayIn(typed) !== null) return asWhen(typed);
  if (!/^[\d.,]+$/.test(typed)) return typed;
  const number = Number(typed.replaceAll(",", ""));
  const said = number >= 1000 ? number.toLocaleString("en-GB") : typed;
  if (labels.some((label) => label.includes("£"))) return `£${said}`;
  const unit = labels[0].split(" ").at(-1);
  return labels.length > 1 && labels.every((label) => label.endsWith(` ${unit}`))
    ? `${said} ${unit}`
    : typed;
}

// ---- The line ------------------------------------------------------------------------

/* How deep each thread from the line turns toward its column: of all the orders there
 * are, one where the fewest threads cross. A line hangs four threads at most. */
export function levels(threads) {
  const crossings = (order) => {
    let count = 0;
    threads.forEach((one, i) =>
      threads.forEach((other, j) => {
        if (i === j) return;
        const within = (x) =>
          x > Math.min(other.x, other.to) && x < Math.max(other.x, other.to);
        if (order[j] < order[i] ? within(one.x) : within(one.to)) count++;
      }),
    );
    return count;
  };
  let best = threads.map((_, at) => at);
  const tried = (order, left) => {
    if (!left.length && crossings(order) < crossings(best)) best = order;
    left.forEach((level) =>
      tried(
        [...order, level],
        left.filter((each) => each !== level),
      ),
    );
  };
  tried([], best);
  return best;
}

// The ticks of a scale from `from` to `to`: a year where it holds several, else a month.
export function ticks(from, to) {
  const list = [];
  const start = new Date(from);
  const years = (to - from) / (365 * DAY);
  const step = years > 2.4 ? 12 : years > 1.2 ? 3 : 2;
  const month = new Date(Date.UTC(start.getUTCFullYear(), 0, 1));
  for (; month.getTime() <= to; month.setUTCMonth(month.getUTCMonth() + step)) {
    if (month.getTime() < from) continue;
    const january = month.getUTCMonth() === 0;
    list.push({
      at: month.getTime(),
      words: january
        ? String(month.getUTCFullYear())
        : MONTHS[month.getUTCMonth()].slice(0, 3),
      year: january,
    });
  }
  return list;
}

// How tall a message stands on the line: by its words, so that a page towers over a note.
export const heightOf = (body) => Math.min(1, Math.sqrt(words(body) / 260));
