/* What the evening comes to: who is singing at each minute, what each stretch of music
 * asks of them, and the words that go out. Everything here is worked out from the data
 * and the actions in force, so the strip, the choir list and the letters can't
 * disagree. */

export const VOICES = ["S", "A", "T", "B"];
export const VOICE = {
  S: "sopranos",
  A: "altos",
  T: "tenors",
  B: "basses",
};
export const capital = (words) => words.charAt(0).toUpperCase() + words.slice(1);
export const listed = (words) =>
  words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
const NUMBER = [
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
];
export const inWords = (n) => NUMBER[n] ?? String(n);

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const DAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");
const dateOf = (iso) => new Date(`${iso}T12:00:00Z`);
export const dayMonth = (iso) =>
  `${dateOf(iso).getUTCDate()} ${MONTHS[dateOf(iso).getUTCMonth()]}`;
export const shortDay = (iso) =>
  `${dateOf(iso).getUTCDate()} ${MONTHS[dateOf(iso).getUTCMonth()].slice(0, 3)}`;
export const weekday = (iso) => DAYS[dateOf(iso).getUTCDay()];
export const longDay = (iso) => `${weekday(iso)} ${dayMonth(iso)}`;

/** The clock `minute` minutes into the evening, as people write it: 7.15. */
export function clock(start, minute) {
  const [hour, past] = start.split(":").map(Number);
  const all = hour * 60 + past + minute;
  return `${Math.floor(all / 60) % 12 || 12}.${String(all % 60).padStart(2, "0")}`;
}

// ---- Music ---------------------------------------------------------------------------

const lastBar = (score) => score.bars.at(-1)[0];
export const firstBar = (score) => score.bars[0][0];
export { lastBar };

/** A stretch of bars in words. A piece's bar 0 is its upbeat. */
export function barWords(score, from, to) {
  const last = lastBar(score);
  if (from === firstBar(score) && to === last) return "all of it";
  if (from === 0) return to === 0 ? "the upbeat" : `the top to bar ${to}`;
  return from === to ? `bar ${from}` : `bars ${from}–${to}`;
}

/** Where a stretch starts and ends, in crotchets from the top. */
export function span(score, from, to) {
  const inside = score.bars.filter(([bar]) => bar >= from && bar <= to);
  const last = inside.at(-1);
  return [inside[0][1], last[1] + last[2]];
}

/** The voices that sing anywhere in a stretch. */
export function singing(score, from, to) {
  const [start, end] = span(score, from, to);
  return [...score.voices].filter((voice) =>
    score.notes.some(
      ([v, , at, length]) =>
        v === voice && at < end - 0.01 && at + length > start + 0.01,
    ),
  );
}

/** Minutes a stretch wants: about five times through at tempo, with as long again to
 *  talk, and never under five. */
export function wants(piece, score, from, to) {
  const [start, end] = span(score, from, to);
  return Math.min(
    30,
    Math.max(5, Math.round((((end - start) / piece.tempo) * 10) / 1)),
  );
}

const LETTERS = ["C", "D♭", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const SHARPER = { 1: "C♯", 3: "D♯", 8: "G♯", 10: "A♯" };
/** The note each voice comes in on, from the bottom up. */
export function firstNotes(score, from, to) {
  const [start, end] = span(score, from, to);
  return [...score.voices]
    .reverse()
    .map((voice) => {
      const note = score.notes
        .filter(
          ([v, , at, l]) => v === voice && at + l > start + 0.01 && at < end - 0.01,
        )
        .sort((a, b) => a[2] - b[2])[0];
      if (!note) return null;
      const name = (score.fifths > 0 && SHARPER[note[4] % 12]) || LETTERS[note[4] % 12];
      return {
        voice,
        midi: note[4],
        name,
        late: note[2] > start + 0.01 && note[1] !== from ? note[1] : null,
      };
    })
    .filter(Boolean);
}

// ---- The choir -----------------------------------------------------------------------

/** Each singer with what they last said, and what the conductor put right. */
export function choirOf(data, fixes = {}) {
  return data.singers.map((singer) => {
    const said = data.messages.filter((message) => message.singer === singer.id);
    const read = said.findLast((message) => !message.superseded);
    const fix = fixes[singer.id];
    const now = fix ?? read;
    const sameRead =
      !fix ||
      (fix.reads === (read?.reads ?? "here") &&
        (fix.reads !== "late" || fix.from === read?.from) &&
        (fix.reads !== "leaves" || fix.until === read?.until));
    return {
      ...singer,
      said,
      why: sameRead ? (read?.why ?? null) : null,
      unsure: fix ? null : (read?.unsure ?? null),
      fixed: Boolean(fix),
      status: now?.reads ?? "here",
      from: now?.reads === "late" ? now.from : 0,
      until: now?.reads === "leaves" ? now.until : Infinity,
    };
  });
}

export const sings = (singer, minute) =>
  !["away", "listens"].includes(singer.status) &&
  minute >= singer.from &&
  minute < singer.until;

/** Whether so few of a voice are here that it can't stand for itself. */
export const few = (here, of) => here / of < 0.6;

/** Singers borrowed into `voice` on `piece`, who are singing at `minute`. */
export function borrowedAt(data, choir, voice, minute, piece = null) {
  if (!piece || !data?.cover?.length) return [];
  const entries = data.cover.filter((c) => c.piece === piece && c.to === voice);
  const ids = [...new Set(entries.flatMap((c) => c.singers))];
  return ids
    .map((id) => choir.find((s) => s.id === id))
    .filter((s) => s && s.voice !== voice && sings(s, minute));
}

export function voiceAt(choir, voice, minute, data = null, piece = null) {
  const all = choir.filter((singer) => singer.voice === voice);
  const own = all.filter((singer) => sings(singer, minute));
  const extra = borrowedAt(data, choir, voice, minute, piece);
  return { all, own, extra, here: [...own, ...extra] };
}

/** How tonight's items compare with an earlier plan: added, moved, or re-timed. */
export function planChanges(items, earlier) {
  if (!earlier?.length) return new Map();
  const prev = new Map(timed(earlier).map((item) => [item.id, item]));
  const map = new Map();
  for (const item of timed(items)) {
    const old = prev.get(item.id);
    if (!old) {
      map.set(item.id, { added: true, deltaMin: item.minutes, movedFrom: null });
    } else {
      const deltaMin = item.minutes - old.minutes;
      const movedFrom = old.start !== item.start ? old.start : null;
      if (deltaMin !== 0 || movedFrom !== null)
        map.set(item.id, {
          added: false,
          deltaMin,
          wasMinutes: old.minutes,
          movedFrom,
        });
    }
  }
  return map;
}

// ---- The evening ---------------------------------------------------------------------

/** The plan's items with the minute each starts and ends. */
export function timed(items) {
  let at = 0;
  return items.map((item) => {
    const start = at;
    at += item.minutes;
    return { ...item, start, end: at };
  });
}

export const totalOf = (items) => items.reduce((sum, item) => sum + item.minutes, 0);

/** The marks that still stand, or stood after the rehearsal on `day`. */
export function standing(marks, day = null) {
  if (!day)
    return marks.map((mark) => ({
      ...mark,
      count: mark.came.length,
      rubbed: Boolean(mark.gone),
    }));
  return marks.flatMap((mark) => {
    const came = mark.came.filter(({ on }) => on <= day);
    if (!came.length) return [];
    const rubbed = Boolean(mark.gone && mark.gone <= day);
    return [{ ...mark, came, count: came.length, rubbed }];
  });
}

export const covers = (item, mark) =>
  item.piece === mark.piece && item.from <= mark.to && item.to >= mark.from;

/** What a stretch lacks between two minutes: voices with no notes in it, and voices it
 *  is about that are short of people or of the one who leads them. */
export function lacks(score, item, marks, choir, data = null) {
  const inIt = singing(score, item.from, item.to);
  const idle = VOICES.filter((voice) => !inIt.includes(voice));
  const about = marks.filter(
    (mark) => !mark.rubbed && !mark.good && covers(item, mark),
  );
  const asked = new Set(about.flatMap((mark) => [...mark.voices]));
  const thin = inIt.flatMap((voice) => {
    const { all, here, extra } = voiceAt(choir, voice, item.start, data, item.piece);
    const leader = all.find((singer) => singer.leads);
    const noLeader = leader && !here.includes(leader) ? leader : null;
    const short = few(here.length, all.length);
    if (!short && !(noLeader && asked.has(voice) && !extra.length)) return [];
    return [
      {
        voice,
        here: here.length,
        of: all.length,
        extra,
        noLeader,
        asked: asked.has(voice),
      },
    ];
  });
  const covered = inIt.flatMap((voice) => {
    const { all, here, extra } = voiceAt(choir, voice, item.start, data, item.piece);
    if (!extra.length) return [];
    const leader = all.find((singer) => singer.leads);
    const noLeader = leader && !here.includes(leader) ? leader : null;
    return [{ voice, here: here.length, of: all.length, extra, noLeader }];
  });
  const leaving = inIt.flatMap((voice) =>
    choir.filter(
      (s) =>
        s.voice === voice &&
        s.status === "leaves" &&
        s.until > item.start &&
        s.until < item.end,
    ),
  );
  return { idle, thin, covered, leaving, about };
}

/** Which later minute, if any, would find more of a thin voice here. */
export function better(choir, voice, minute, end) {
  const now = voiceAt(choir, voice, minute).here.length;
  const later = [...new Set(choir.filter((s) => s.voice === voice).map((s) => s.from))]
    .filter((at) => at > minute && at < end)
    .sort((a, b) => a - b);
  for (const at of later) {
    const then = voiceAt(choir, voice, at).here.length;
    if (then > now) return { at, here: then };
  }
  return null;
}

// ---- What goes out -------------------------------------------------------------------

const percent = (speed) => (speed === 100 ? "at full speed" : `at ${speed}% speed`);

export function orderLines(data, book, items) {
  const { start } = data.rehearsal;
  return timed(items).map((item) => {
    const at = clock(start, item.start);
    if (!item.piece) return { at, what: item.label, minutes: item.minutes };
    const piece = data.pieces.find(({ id }) => id === item.piece);
    return {
      at,
      what: `${piece.title}, ${barWords(book[item.piece], item.from, item.to)}`,
      minutes: item.minutes,
    };
  });
}

export const planWords = (data, book, items) =>
  `${orderLines(data, book, items)
    .map(({ at, what, minutes }) => `${at} ${what} (${minutes} min)`)
    .join("; ")}. ${totalOf(items)} of ${data.rehearsal.minutes} minutes.`;

const practiceLine = (data, book, item) => {
  const piece = data.pieces.find(({ id }) => id === item.piece);
  return `${piece.title}, ${barWords(book[item.piece], item.from, item.to)}, ${percent(item.speed)}`;
};

export const homeWords = (data, book, home) =>
  home.length
    ? VOICES.flatMap((voice) => {
        const own = home.filter((item) => item.voices.includes(voice));
        return own.length
          ? [
              `${capital(VOICE[voice])}: ${own.map((i) => practiceLine(data, book, i)).join("; ")}`,
            ]
          : [];
      }).join(". ")
    : "Nothing to take home.";

/** Every letter of the handover, exactly as it would go. */
export function letters(data, book, { items, home, marks, choir }) {
  const { rehearsal } = data;
  const lines = orderLines(data, book, items);
  const order = lines.map(({ at, what }) => `${at}  ${what}`).join("\n");
  const ends = clock(rehearsal.start, Math.max(totalOf(items), rehearsal.minutes));
  const coverNotes = (data.cover ?? [])
    .map((entry) => {
      const piece = data.pieces.find(({ id }) => id === entry.piece);
      const who = entry.singers
        .map((id) => choir.find((s) => s.id === id))
        .filter((s) => s && !["away", "listens"].includes(s.status));
      if (!piece || !who.length) return null;
      const first = timed(items).find((item) => item.piece === entry.piece);
      const when = first ? ` at ${clock(rehearsal.start, first.start)}` : "";
      return `${listed(who.map((s) => s.name))} sit with the ${VOICE[entry.to]} on ${piece.short}${when}.`;
    })
    .filter(Boolean);
  const hallNote = rehearsal.hallNote ? `\n\n${rehearsal.hallNote}` : "";
  const everyoneExtra = coverNotes.length ? `\n\n${coverNotes.join(" ")}` : "";
  const out = [
    {
      to: "Everyone coming tonight",
      text: `Tonight at ${rehearsal.where}, ${clock(rehearsal.start, 0)} to ${ends}.${hallNote}\n\n${order}${everyoneExtra}\n\n${rehearsal.conductor}`,
    },
  ];
  for (const entry of data.cover ?? []) {
    const piece = data.pieces.find(({ id }) => id === entry.piece);
    const who = entry.singers
      .map((id) => choir.find((s) => s.id === id))
      .filter((s) => s && !["away", "listens"].includes(s.status));
    if (!piece || !who.length) continue;
    const missing = entry.for ? choir.find((s) => s.id === entry.for) : null;
    const first = timed(items).find((item) => item.piece === entry.piece);
    const when = first ? ` at ${clock(rehearsal.start, first.start)}` : "";
    const reason = missing
      ? `${missing.name} can’t sing tonight${missing.why ? ` (${missing.why})` : ""}, so `
      : "";
    out.push({
      to: listed(who.map((s) => s.full)),
      text: `${listed(who.map((s) => s.name))}, ${reason}could you sit with the ${VOICE[entry.to]} on ${piece.title}${when}?${entry.note ? ` ${entry.note}` : ""}${hallNote}\n\n${rehearsal.conductor}`,
    });
  }
  for (const voice of VOICES) {
    const own = home.filter((item) => item.voices.includes(voice));
    if (!own.length) continue;
    const what = own
      .map((item) => {
        const words = marks
          .filter(
            (m) => !m.rubbed && !m.good && m.voices.includes(voice) && covers(item, m),
          )
          .map((m) => `“${m.words}”`);
        return (
          practiceLine(data, book, item) + (words.length ? `: ${words.join(", ")}` : "")
        );
      })
      .join("\n");
    out.push({
      to: capital(VOICE[voice]),
      with: "practice track",
      text: `Your line on its own, then with everybody:\n\n${what}\n\n${rehearsal.conductor}`,
    });
  }
  const starts = timed(items)
    .filter((item) => item.piece)
    .map((item) => {
      const piece = data.pieces.find(({ id }) => id === item.piece);
      const notes = firstNotes(book[item.piece], item.from, item.to);
      const said = notes
        .map(
          ({ voice, name, late }) =>
            `${capital(VOICE[voice])} ${name}${late ? `, in at ${late}` : ""}`,
        )
        .join("; ");
      const cues = marks
        .filter((m) => !m.rubbed && !m.good && covers(item, m))
        .toSorted((a, b) => a.from - b.from)
        .map((m) => `bar ${m.from} (${m.voices}): “${m.words}”`);
      const cover = (data.cover ?? [])
        .filter((c) => c.piece === item.piece)
        .map((c) => {
          const names = c.singers
            .map((id) => choir.find((s) => s.id === id)?.name)
            .filter(Boolean);
          return names.length ? `${listed(names)} on ${VOICE[c.to]}` : "";
        })
        .filter(Boolean);
      const piano = [
        ...(piece.unaccompanied ? ["Unaccompanied — starting notes only"] : []),
        ...(item.piano ? [item.piano] : []),
      ];
      const extra = [...piano, ...cues, ...cover];
      const bar = item.from === 0 ? "the upbeat" : `bar ${item.from}`;
      return `${clock(rehearsal.start, item.start)}  ${piece.title} from ${bar}. ${said}.${extra.length ? `\n       ${extra.join("; ")}.` : ""}`;
    });
  if (starts.length)
    out.push({
      to: `${rehearsal.pianist}, at the piano`,
      text: `Where we start, the notes to give, and what we’re watching:${hallNote}\n\n${starts.join("\n")}\n\n${rehearsal.conductor}`,
    });
  for (const singer of choir.filter(({ status }) => status === "away")) {
    const own = items.filter(
      (item) =>
        item.piece &&
        singing(book[item.piece], item.from, item.to).includes(singer.voice),
    );
    // Each stretch their voice sings, with what is pencilled there for it.
    const what = own.map((item) => {
      const piece = data.pieces.find(({ id }) => id === item.piece);
      const words = marks
        .filter(
          (m) =>
            !m.rubbed && !m.good && m.voices.includes(singer.voice) && covers(item, m),
        )
        .map((m) => `“${m.words}” at ${m.from}`);
      return `${piece.title}, ${barWords(book[item.piece], item.from, item.to)}${words.length ? `: ${words.join(", ")}` : ""}`;
    });
    const track = home.some((item) => item.voices.includes(singer.voice));
    const next = rehearsal.left[0];
    const voice = VOICE[singer.voice];
    // Somebody who may come yet needs the order, not a goodbye.
    if (singer.unsure) {
      out.push({
        to: singer.full,
        text: `${singer.name}, if you can make it after all, this is where we’ll be:\n\n${order}\n\n${rehearsal.conductor}`,
      });
      continue;
    }
    out.push({
      to: singer.full,
      text: [
        `${singer.name.replace(/ .\.$/, "")}, sorry you can’t be there tonight.${what.length ? ` The ${voice} are singing:` : ` The ${voice} have nothing you’d miss.`}`,
        ...(what.length ? [what.join("\n")] : []),
        ...(track || next
          ? [
              [
                track ? `The ${voice}’ practice track is with this.` : "",
                next ? `See you on ${dayMonth(next)}.` : "",
              ]
                .filter(Boolean)
                .join(" "),
            ]
          : []),
        rehearsal.conductor,
      ].join("\n\n"),
    });
  }
  return out;
}
