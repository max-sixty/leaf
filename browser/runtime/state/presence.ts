// Every timestamp the page renders was written by its server. Keep the browser's one
// measured offset here, beside the readings that depend on it, so no seat can
// accidentally render against a second clock.
import { Atom, Context, Layer, Schema, UiAtom } from "/vendor/effect-ui.js";
import { getService } from "../base/document-context.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import type { Preview } from "../base/preview-declaration.js";
import type { ServedState } from "../../types/contract.js";

// The calibrated server time in epoch milliseconds, as every atom reading of the clock
// reads it: set at each tick, and as the server's time first arrives or the skew moves a
// whole second, since a reading made before the server's time arrived answers against
// the wrong clock. It is set unpinned, so a reading inside `atClock` never pins it. Off
// Leaf no timer ticks and no server calibrates it, so it holds the time the page loaded.
const clock = createStateAtom(Date.now());
const clockAtom = clock.atom;

export type PresenceService = Readonly<{
  clockNow: () => number;
  saidNow: () => string;
  atClock: <T>(at: number, read: () => T) => T;
  tickClock: (reportError: (reason: unknown, context: string) => unknown) => void;
  observeServerNow: (
    now: string | null | undefined,
    reportError?: (reason: unknown, context: string) => unknown,
  ) => void;
  readPinned: () => number | null;
  activityTransitionDue: (state: ServedState | null) => boolean;
}>;

function createPresenceState(): PresenceService {
  let skew = 0;
  let hasSkew = false;
  // The skew the clock was last set against.
  let notifiedSkew = 0;
  // The moment a reading answers for while one made at a moment already past is read
  // again (`atClock`), else none.
  let heldAt: number | null = null;
  const wallNow = () => Date.now() + skew;
  const currentNow = () => heldAt ?? wallNow();
  clock.set(wallNow());
  return {
    clockNow: currentNow,
    // When a gesture was made, on the clock every other reading of a message uses. A
    // message this page paints before the log names it still has to say when it was said,
    // and the browser's own clock is the one reading that can disagree with the rest.
    saidNow: () => new Date(currentNow()).toISOString(),
    // `read` again at the moment `at`, as a standing preview reads its target again with the
    // clock it first read (annotations/preview.js), so a presentation whose only change is the clock
    // changes nothing it says: every clock reading inside answers for `at`, a reader's that
    // takes `get` included, which reads the words for `at` and follows the clock as a reading
    // made now does (`ago`). Every atom samples the clock unpinned, so an atom
    // built inside follows the clock once the pin is gone.
    atClock<T>(at: number, read: () => T): T {
      const was = heldAt;
      heldAt = at;
      try {
        return read();
      } finally {
        heldAt = was;
      }
    },
    tickClock(reportError) {
      try {
        clock.set(wallNow());
      } catch (error) {
        reportError(error, "clock paint failed");
      }
    },
    observeServerNow(now, reportError) {
      if (!now) return;
      const parsed = Date.parse(now);
      if (Number.isNaN(parsed)) return;
      const next = parsed - Date.now();
      const first = !hasSkew;
      hasSkew = true;
      // Every reading carries the server's time to the millisecond, so the measured skew
      // jitters with each one. No reading shows a time finer than a second, so the clock
      // is set again only once the skew is a whole second from the one it was set
      // against; `clockNow` and `saidNow` still use the exact skew.
      skew = next;
      if (first || Math.abs(next - notifiedSkew) >= 1000) {
        notifiedSkew = next;
        try {
          clock.set(wallNow());
        } catch (error) {
          if (reportError) reportError(error, "clock calibration failed");
          else throw error;
        }
      }
    },
    readPinned: () => heldAt,
    activityTransitionDue: (state) => currentNow() >= activityTransitionAt(state),
  };
}

export class Presence extends Context.Service<Presence, PresenceService>()(
  "leaf/Presence",
) {
  static readonly layer = Layer.sync(Presence, createPresenceState);
}

/** The document's calibrated clock as a read-only Effect UI shared Atom (epoch
 *  milliseconds). Widgets should derive displayed values through a `UiAtom.family` or
 *  `Atom.make` rather than subscribing a component directly to raw milliseconds. */
export const Clock: UiAtom.Shared<"Clock", number> = UiAtom.share(clockAtom, {
  name: "Clock",
});
// How long ago a server timestamp was, rounded to its nearest unit. `ago` formats for a
// sentence (and for `lf-age`, age.js), switching to its calendar date (`dayWords`) once
// it reaches 30 days so old timestamps stay readable instead of counting days
// indefinitely. `shortAgo` keeps the compact elapsed figure (`45d`) where a seat has
// room for the figure alone or reads as a duration ("the longest for 45d"), rounding the
// same way under 30 days so two seats never give one moment two different ages. A
// timestamp that names no moment has no age. A reader that follows the clock reads each
// through `get`; one that reads an age once, as a preview does, says at which moment
// (`agoAt`, with `clockNow()`).
const DATE_AFTER_DAYS = 30;
const formatAge = (ts: string | null | undefined, now: number, compact: boolean) => {
  const then = Date.parse(ts ?? "");
  if (Number.isNaN(then)) return "";
  const span = elapsed(then, now);
  if (!compact && span?.[1] === "d" && span[0] >= DATE_AFTER_DAYS)
    return dayWords(new Date(then), dayOf(new Date(now)));
  return ageWords(span, compact);
};
export const agoAt = (ts: string | null | undefined, now: number) =>
  formatAge(ts, now, false);
// What a reader that takes `get` reads of a moment's words: the atom of them, which
// follows the clock, or, in a reading made at a moment already past (`atClock`), the
// words for that moment, computed as the atom computes them, while it follows the atom
// as a reading made now would.
const wordsWith = <T>(get: AtomRead, atom: Atom.Atom<T>, words: (now: number) => T) => {
  const now = get(atom);
  const pinnedAt = getService(Presence).readPinned();
  return pinnedAt === null ? now : words(pinnedAt);
};
// Each age a reader reads through `get`, one atom for each moment and wording, so it
// follows the clock only as far as the words it shows: a tick that leaves them as they
// were wakes none.
const ageAtoms = Atom.family((key: `${"ago" | "short"} ${string}`) => {
  const compact = key.startsWith("short");
  const ts = key.slice(key.indexOf(" ") + 1);
  return Atom.make((get) => formatAge(ts, get(clockAtom), compact));
});
/** The words of each moment's age as `ago` reads them, for a view that draws one, keyed
 *  `ago <moment>` (age.js). */
export const AgeWords = UiAtom.family(ageAtoms, { name: "AgeWords" });
const ageWith = (get: AtomRead, ts: string | null | undefined, compact: boolean) =>
  ts
    ? wordsWith(get, ageAtoms(`${compact ? "short" : "ago"} ${ts}`), (now) =>
        formatAge(ts, now, compact),
      )
    : "";
export const ago = (get: AtomRead, ts: string | null | undefined) =>
  ageWith(get, ts, false);
export const shortAgo = (get: AtomRead, ts: string | null | undefined) =>
  ageWith(get, ts, true);
// The figure and unit of an age, none under 45 seconds. The rounded figure picks the
// unit, so 59 minutes and 40 seconds reads "1h", never "60m".
const elapsed = (then: number, now: number): [number, "m" | "h" | "d"] | null => {
  const secs = Math.max(0, (now - then) / 1000);
  if (secs < 45) return null;
  const minutes = Math.round(secs / 60);
  if (minutes < 60) return [minutes, "m"];
  const hours = Math.round(secs / 3600);
  return hours < 24 ? [hours, "h"] : [Math.round(secs / 86400), "d"];
};
const ageWords = (span: ReturnType<typeof elapsed>, compact: boolean) =>
  span ? `${span[0]}${span[1]}${compact ? "" : " ago"}` : compact ? "now" : "just now";

// A time of day as the reader's platform writes it: its locale's hour cycle, in the
// zone the browser keeps ("3:24 PM" in American English, "15:24" in British), as are
// the dates below. A reader checks a time against their own clock, calendar and logs,
// which already read that way. The instant is the server's, as written, so no skew
// applies.
export const timeOfDay = (at: Date | number) =>
  new Date(at).toLocaleTimeString(undefined, { timeStyle: "short" });

// The clock time behind an age or a time, with its weekday, date and zone, named as
// briefly as the platform names it: "Sat, Aug 15, 2026, 2:02 PM PT". An age says how
// long ago, and a reader checking a message against a commit, a meeting or a log line
// needs when.
export function clockTime(ts: string | null | undefined) {
  const at = new Date(ts ?? NaN);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "shortGeneric",
  });
}
// The reader's calendar day an instant falls on, counted in days, so consecutive days
// differ by one.
const dayOf = (at: Date) =>
  Math.round(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86400000);

// When a message was said. Within the hour, how long ago ("just now", "12m ago"),
// which reads at a glance and is as exact as a clock to the minute. After that, its
// time of day, and its day unless that is today ("3:24 PM", "Yesterday 3:24 PM",
// "Nov 13 3:29 PM"), which its preview names with the weekday and zone
// (`clockTime`): each reply says what was true when it was sent ("I'm building it
// now"), and an age past the hour rounds to hours or days, so replies hours apart
// both read "1d ago" a day later. Each time names its own day, so one read alone, as
// below the first message scrolled away, is never taken for today's.
const recentWords = (at: Date, now: number) => {
  const span = elapsed(at.getTime(), now);
  return !span || span[1] === "m" ? ageWords(span, false) : "";
};
// `today` is the reader's day, as `dayOf` counts it.
const dayWords = (at: Date, today: number) => {
  if (dayOf(at) === today) return "";
  if (dayOf(at) === today - 1) return "Yesterday";
  const thisYear = at.getFullYear() === new Date(today * 86400000).getUTCFullYear();
  return at.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(thisYear ? {} : { year: "numeric" }),
  });
};
type Said = { day: string; time: string };
// The reader's day, which a tick moves once a day.
const todayAtom = Atom.make((get) => dayOf(new Date(get(clockAtom))));
// Whether a timestamp names a moment, which is what a message says when it was said by.
export const namesMoment = (ts: string | null | undefined): ts is string =>
  Boolean(ts) && !Number.isNaN(new Date(ts ?? "").getTime());
// When each moment was said, as `ago`'s atoms keep an age: one atom for each moment
// `namesMoment` accepts. Within the hour it says an age, which follows the clock
// (`recent`); past it, its time and day, which follow only the day, so a tick, or a
// calibration that puts the moment back within the hour, formats a time of day only
// where the words change. A drawn message reads its own
// (records/thread/transcript.js, `SaidTime`), so a tick redraws the time of each message
// whose words it changes, and nothing else.
export const Said = UiAtom.family(
  Atom.family((ts: string) => {
    const at = new Date(ts);
    const recent = Atom.make((get) => recentWords(at, get(clockAtom)));
    return Atom.make((get): Said => {
      const time = get(recent);
      return time
        ? { day: "", time }
        : { day: dayWords(at, get(todayAtom)), time: timeOfDay(at) };
    }).pipe(Atom.withEquality<Said>((a, b) => a.day === b.day && a.time === b.time));
  }),
  {
    name: "Said",
    schema: Schema.Struct({ day: Schema.String, time: Schema.String }),
  },
);
// What an age or a time previews (annotations/preview.js): the clock time, day and zone of the
// instant its element holds, a `<time>` or an `lf-age`, so every one the page draws
// declares one function and holds its instant once, in `datetime`, where the platform
// keeps it.
export function agePreview(this: Element): Preview | null {
  const at = clockTime(this.getAttribute("datetime"));
  return at ? { name: at } : null;
}

// Temporal policy belongs to the server's canonical activity fold. The browser uses
// its calibrated copy of server time only to ask for the next projection when that
// fold says an answer can change; it never decides what the new answer is.
// `activityTransitionAt` is when, on the server's clock, the page's activity in an
// answer can next change without any file moving, or Infinity when none is timed. A
// neighbour's needs no clock here: its own server republishes its row at its
// transition, which moves the pages reading the news names (host/live-leaves.js).
export const activityTransitionAt = (state: ServedState | null) => {
  const at = state?.activity.next_transition_at;
  return at ? Date.parse(at) : Infinity;
};
