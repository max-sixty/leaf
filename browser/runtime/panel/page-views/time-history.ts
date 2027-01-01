/* The page's life as Time draws it (time.ts): strands of work, and the lines they are
 * drawn on.
 *
 * A strand is one act of the user's with those it waits with, or one task the agent
 * opened, and all that came of it. The log says what happened when (page-log.ts). The
 * page's private trace, where there is one, adds when somebody was at the page and why
 * the agent left a strand waiting (trace-reading.ts).
 *
 * Every length is by the clock, a wait over a night included, since that is how long the
 * user waited. */
import type { ServedTraceResponse } from "../../../types/contract.js";
import { elapsed } from "../../lib/time-axis.js";
import { type PageLog, readPageLog } from "./page-log.js";
import {
  type Halt,
  PAUSE,
  type Stretch,
  inside,
  lasts,
  readTrace,
} from "./trace-reading.js";

export type Moment = {
  /** The same each time the log is read. */
  readonly key: string;
  readonly at: number;
  /** When it ended, for a moment that lasted. */
  readonly until?: number | undefined;
  /** The user's `asked` and `picked`, the agent's words (`told`) and status lines
   *  (`said`), and `noted` for the rest. */
  readonly mark: "asked" | "picked" | "told" | "said" | "noted";
  readonly words: string;
  readonly strand: Strand;
  /** The name of the revision it put live. */
  readonly revision?: string | undefined;
};
export type Strand = {
  readonly moments: Moment[];
  readonly thread: string | null;
  /** The element it is about. */
  readonly element: string | null;
  /** How long the agent had it: from the act, or its own task's first start, until it
   *  ended it. `Infinity` for a start or an end that hasn't come. */
  from: number;
  to: number;
  /** Whether the agent ended it, rather than the user's resolve. */
  settled: boolean;
  /** Whether the user asked for it. */
  readonly asked: boolean;
  /** When the agent had it in hand. */
  readonly work: { readonly from: number; to: number }[];
  /** When the agent could not be at work on it, and why. */
  halts: readonly Halt[];
};
export type Line = ReturnType<typeof lineOf>;
export type History = ReturnType<typeof readHistory>;

const MINUTE = 60_000;
const SPANS = [60, 90, 120, 180, 240].map((minutes) => minutes * MINUTE);
// The least of a line that words take.
const LABEL = 0.24;
const SCALES = [
  5, 10, 15, 20, 30, 40, 50, 60, 80, 100, 120, 150, 180, 240, 300, 360, 480,
];
/** How long a line's whole width lasts, to hold `length`. It goes up in steps, so that
 *  the marks the user is on stay where they are as the newest line grows. */
const scaleFor = (length: number) =>
  (SCALES.find((minutes) => minutes * MINUTE >= length) ?? SCALES.at(-1)!) * MINUTE;
const ENDS = { done: "Done", failed: "Failed", dropped: "Dropped" };

function readStrands(log: PageLog) {
  const { steps, wordsOf } = readPageLog(log);
  const strands: Strand[] = [];
  // The strand of each event and task, and the latest in each thread.
  const strandOf = new Map<string, Strand>();
  const latestIn = new Map<string, Strand>();
  // What waited together, by each of its acts, and by the event that ended the wait.
  const { asks } = log.turns;
  const askOf = new Map(asks.flatMap((ask) => ask.events.map((id) => [id, ask])));
  const endedBy = Map.groupBy(asks, ({ settled, stopped }) => settled ?? stopped);
  for (const step of steps) {
    const { event, at, undone, thread, cause } = step;
    if (undone) continue;
    const { id, kind } = event;
    const byUser = event.author === "user";
    const ask = askOf.get(id);
    const open = (about: string | null = null, asked = false): Strand => {
      const strand: Strand = {
        ...{ moments: [], work: [], halts: [], thread, asked, settled: false },
        element: (thread && latestIn.get(thread)?.element) ?? about,
        ...{ from: asked ? at : Infinity, to: Infinity },
      };
      strands.push(strand);
      strandOf.set(id, strand);
      return strand;
    };
    let told = 0;
    const tell = (
      strand: Strand | undefined,
      mark: Moment["mark"],
      words: string,
      revision?: string,
    ) => {
      const key = `${id}/${told++}`;
      strand?.moments.push({ key, at, mark, words, strand, revision });
    };
    const ofAct = (one: string) => strandOf.get(one);

    let own: Strand | undefined;
    if (kind === "comment" || kind === "reply" || kind === "action" || ask) {
      const about = event.anchor?.element ?? event.widget ?? null;
      // An answer goes with what it answers, a message that waits with those it waits
      // with, and any other of the agent's with the thread's latest.
      const other = !byUser && thread ? latestIn.get(thread) : undefined;
      own =
        [event.responds ?? "", ...(ask?.events ?? [])].map(ofAct).find(Boolean) ??
        other ??
        open(about, ask !== undefined);
      strandOf.set(id, own);
      if (thread) latestIn.set(thread, own);
    }
    if (event.activation)
      tell(
        ofAct(cause?.item ?? "") ?? own ?? open(),
        "noted",
        `Page changed, r${event.revision}`,
        event.activation,
      );
    if (kind === "comment" || kind === "reply") {
      const words = wordsOf(event);
      if (words || byUser) tell(own, byUser ? "asked" : "told", words || "Message");
      else if (event.no_reply) tell(own, "noted", "Settled without words");
    } else if (kind === "action") {
      const question = event.facts?.names?.[event.widget!] ?? "";
      const join = question.endsWith("?") ? " " : ": ";
      tell(own, "picked", [question, wordsOf(event)].filter(Boolean).join(join));
    } else if (kind === "edit" && own) tell(own, "asked", "Edited");
    if (kind === "task" || event.task) {
      const about = event.subject && "id" in event.subject ? event.subject.id : null;
      tell(open(about), "noted", event.task?.title ?? event.title!);
    }
    if (kind === "delivery" && event.phase === "opened" && !event.reminder)
      for (const taken of new Set(event.events!.map(ofAct)))
        tell(taken, "noted", "Taken up");

    const begun = ofAct(step.starts ?? "");
    if (begun) {
      begun.from = Math.min(begun.from, at);
      if (begun.work.at(-1)?.to !== Infinity)
        begun.work.push({ from: at, to: Infinity });
    }
    for (const item of step.rests) {
      const last = ofAct(item)?.work.at(-1);
      if (last) last.to = Math.min(last.to, at);
    }
    if (kind === "task_status") {
      const strand = ofAct(event.item!);
      const end = ENDS[event.state as keyof typeof ENDS];
      // The user's act ends as it is settled, and a task of the agent's own as it says.
      if (end && strand && !strand.asked) strand.to = at;
      const words = [end, event.detail].filter(Boolean).join(": ");
      const mark = step.starts ? "said" : "noted";
      tell(strand, mark, words || (step.starts ? "At work" : "Put down"));
    } else if (kind !== "reply" && step.starts && event.detail)
      tell(begun, "said", String(event.detail));
    if (kind === "resolve")
      tell(latestIn.get(thread!), "noted", byUser ? "You resolved it" : "Resolved");
    if (kind === "reopen")
      tell(latestIn.get(thread!), "noted", byUser ? "You reopened it" : "Reopened");
    for (const { events, settled } of endedBy.get(id) ?? []) {
      const strand = events.map(ofAct).find(Boolean);
      if (strand) Object.assign(strand, { to: at, settled: settled !== null });
    }
  }
  return strands.filter(({ moments }) => moments.length);
}

export const byUser = ({ mark }: Moment) => mark === "asked" || mark === "picked";
/** One line: `span` is how long its whole width lasts, and `alone` one that stands for
 *  the agent's work between two sittings. */
function lineOf(
  { from, to }: Stretch,
  span: number,
  marks: readonly Moment[],
  strands: readonly Strand[],
  labelled: (moment: Moment, order: number) => boolean,
  how: { readonly alone: boolean; readonly continues: boolean },
) {
  const held = strands
    .filter((one) => one.from <= to && one.to > from)
    .toSorted((a, b) => a.from - b.from);
  // What began here, and what the user still waits on, stands in lanes, each as full as
  // it can be. A task of the agent's own that goes on is only a hair.
  const began: Strand[][] = [];
  for (const strand of held.filter((one) => one.asked || one.from >= from)) {
    const lane = began.find((each) => each.at(-1)!.to <= strand.from);
    if (lane) lane.push(strand);
    else began.push([strand]);
  }
  // The words with room to stand here, and how much of the width each has.
  const labels = new Map<Moment, number>();
  let next = 1;
  for (const [order, moment] of [...marks.filter(byUser).entries()].toReversed()) {
    const x = (moment.at - from) / span;
    if (!moment.words || !labelled(moment, order) || next - x < LABEL) continue;
    labels.set(moment, next - x);
    next = x;
  }
  const carried = held.filter((one) => !one.asked && one.from < from);
  return { from, to, span, marks, labels, began, carried, ...how };
}

/** What halted the agent, in Leaf's words, and how long where that has ended. */
const haltWords = ({ from, to, why }: Halt, agent: string) => {
  const words = {
    asked: `Waited for you in ${agent}`,
    quota: "Out of quota",
    failed: "Turn failed",
    stopped: "Stopped",
    gone: "No agent",
  }[why];
  return to === Infinity ? words : `${words}, ${lasted(to - from)}`;
};

/** What halted the agent for more than half of a wait. */
const mostly = (halts: readonly Halt[], { from, to }: Stretch) =>
  halts.find(
    ({ why }) =>
      sum(halts.map((one) => (why === one.why ? one.to - one.from : 0))) >
      (to - from) / 2,
  )?.why;

/** `trace` is the page's private trace as it was read at `at`, or null where it has
 *  none. */
export function readHistory(
  log: PageLog,
  agent: string,
  trace: { readonly rows: ServedTraceResponse; readonly at: number } | null,
) {
  const strands = readStrands(log);
  const { away, visits, halts } = readTrace(trace?.rows ?? []);
  for (const strand of strands) {
    const { from, to, moments } = strand;
    // A halt that still stood as the trace was read is known to have stood until then.
    const known = trace && from < trace.at ? halts : [];
    strand.halts = inside(
      known.map((halt) =>
        to < Infinity && halt.to === Infinity ? { ...halt, to: trace!.at } : halt,
      ),
      strand,
    );
    const told = strand.halts.map((halt) => ({
      ...{ key: `${moments[0]!.key}@${halt.from}`, at: halt.from, until: halt.to },
      ...{ mark: "noted" as const, strand, words: haltWords(halt, agent) },
    }));
    moments.push(...told);
    moments.sort((a, b) => a.at - b.at);
  }
  const moments = strands
    .flatMap((strand) => strand.moments)
    .toSorted((a, b) => a.at - b.at);
  const sittings: { readonly from: number; to: number }[] = [];
  const heard = [
    ...moments
      .filter(({ until }) => until === undefined)
      .map((moment) => ({
        ...{ from: moment.at, to: moment.at },
        together: byUser(moment) || moment.mark === "told",
      })),
    ...visits.filter(lasts).map((visit) => ({ ...visit, together: true })),
  ].toSorted((a, b) => a.from - b.from);
  let last = -Infinity;
  let sitting: (typeof sittings)[number] | undefined;
  for (const { from, to, together } of heard) {
    // A sitting lasts while the user waits and the agent keeps saying what it is doing.
    if (from - last >= PAUSE) sitting = undefined;
    const waited =
      sitting !== undefined &&
      strands.some((one) => one.asked && one.from <= sitting!.to && one.to >= from);
    last = Math.max(last, to);
    if (!together) continue;
    if (sitting && (from - sitting.to < PAUSE || waited))
      sitting.to = Math.max(sitting.to, to);
    else sittings.push((sitting = { from, to }));
  }
  // No sitting is cut for the sake of less than a third of a line.
  const parts = ({ from, to }: Stretch, span: number) =>
    Math.max(1, Math.ceil((to - from) / span - 0.3));
  const count = (span: number) => sum(sittings.map((each) => parts(each, span)));
  const most = Math.max(16, sittings.length * 1.35);
  const fits = SPANS.find((span) => count(span) <= most) ?? SPANS.at(-1)!;
  const cutsOf = (sitting: Stretch) => {
    const count = parts(sitting, fits);
    return Array.from({ length: count }, (_, part) => ({
      from: sitting.from + part * fits,
      to: part === count - 1 ? sitting.to : sitting.from + (part + 1) * fits,
    }));
  };
  const longest = Math.max(
    0,
    ...sittings.flatMap(cutsOf).map(({ from, to }) => to - from),
  );
  // The last mark on a line has room after it for words, where the lines are few.
  const few = count(fits) <= 3;
  const span = scaleFor(longest * (few ? 1 / (0.99 - LABEL) : 1.02));

  const waits = strands
    .filter(({ asked, settled }) => asked && settled)
    .map((strand) => ({
      strand,
      took: strand.to - strand.from,
      why: mostly(strand.halts, strand),
    }))
    .toSorted((a, b) => a.took - b.took);
  const usual = waits[Math.ceil(waits.length / 2) - 1]?.took ?? 0;
  // Each wait that is long, or went mostly on a halt: how long it took, and why where a
  // halt says. One still open at a halt has only that.
  const slow = new Map<
    Strand,
    { readonly took?: number; readonly why?: Halt["why"] }
  >();
  for (const { strand, took, why } of waits)
    if (took >= Math.max(MINUTE, why ? 0 : 3 * usual))
      slow.set(strand, { took, ...(why && { why }) });
  for (const strand of strands) {
    const last = strand.halts.at(-1);
    if (strand.asked && last?.to === Infinity) slow.set(strand, { why: last.why });
  }

  // What the agent did between two sittings, or ever on a page that has had none.
  const aloneIn = (after: number, until: number) => {
    const marks = moments.filter(
      ({ at, mark, revision }) =>
        at > after && at < until && (mark === "said" || revision),
    );
    if (!marks.length) return [];
    const [from, to] = [marks[0]!.at, marks.at(-1)!.at];
    const how = { alone: true, continues: false };
    return to - from < PAUSE && sittings.length
      ? []
      : [lineOf({ from, to }, to - from, marks, [], () => false, how)];
  };
  const lines = sittings.flatMap((sitting, index) => {
    const cuts = cutsOf(sitting);
    const drawn = cuts.map((cut, part) => {
      const last = part === cuts.length - 1;
      const marks = moments.filter(
        ({ at }) => at >= cut.from && (last ? at <= cut.to : at < cut.to),
      );
      const labelled = (moment: Moment, order: number) =>
        few || (!part && !order) || slow.has(moment.strand);
      const how = { alone: false, continues: part > 0 };
      return lineOf(cut, span, marks, strands, labelled, how);
    });
    return [...drawn, ...aloneIn(sitting.to, sittings[index + 1]?.from ?? Infinity)];
  });
  lines.unshift(...aloneIn(-Infinity, sittings[0]?.from ?? Infinity));
  const revisions = moments.filter(({ revision }) => revision);
  const byKey = new Map(moments.map((moment) => [moment.key, moment]));
  return {
    ...{ lines, sittings, span, strands, byKey, waits, usual, slow, revisions },
    ...{ agent, away },
  };
}

export const sum = (all: readonly number[]) =>
  all.reduce((total, each) => total + each, 0);
/** A length of time, to the minute once it has lasted one. */
export const lasted = (ms: number) => {
  const unit = ms < MINUTE ? 1000 : MINUTE;
  return elapsed(Math.round(ms / unit) * unit);
};
const DAY = { weekday: "short", day: "numeric", month: "short" } as const;
export const dayOf = (at: number) => new Date(at).toLocaleDateString(undefined, DAY);
