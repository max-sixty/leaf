/* The page's life as Time draws it (time.ts): strands of work, and the lines they are
 * drawn on.
 *
 * A strand is one act of the user's, or one task the agent opened, with all that came of
 * it. The log says what happened when, and the served state's tasks say which acts asked
 * for an answer and what ended each, so nothing here decides that again. The page's
 * private trace, where there is one, adds when somebody was at the page and why the
 * agent left a strand waiting (trace-reading.ts). */
import type {
  ServedEventsResponse,
  ServedState,
  ServedTraceResponse,
} from "../../../types/contract.js";
import { excerptWords } from "../../shared/text-format.js";
import { fragmentWords, markdownBodyFragment } from "../../shared/markdown.js";
import { elapsed } from "../../lib/time-axis.js";
import { type Halt, PAUSE, type Stretch, inside, readTrace } from "./trace-reading.js";

export type Moment = {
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
  /** Its place among them. */
  readonly id: number;
  readonly moments: Moment[];
  readonly thread: string | undefined;
  /** The element it is about. */
  readonly element: string | null;
  /** How long the agent had it: from the act, or its own task's first start, until it
   *  ended it. `Infinity` for a start or an end that hasn't come. */
  from: number;
  to: number;
  /** When the user resolved its thread, answered or not. */
  closed: number;
  /** Whether the user asked for it. */
  readonly asked: boolean;
  /** When the agent said it was at work on it. */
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
const ALWAYS = { from: -Infinity, to: Infinity };
const ENDS = { done: "Done", failed: "Failed", dropped: "Dropped" };

type Task = NonNullable<ServedState["browser"]>["views"][string]["tasks"][number];
const answered = (task: Task) => task.answer?.event?.seq ?? Number.MAX_SAFE_INTEGER;

function readStrands(events: ServedEventsResponse, state: ServedState) {
  const view = Object.values(state.browser?.views ?? {}).at(-1);
  const tasks = new Map(view?.tasks.map((task) => [task.id, task]));
  const updates = [...tasks.values()]
    .filter(({ source }) => source.kind === "update")
    .toSorted((a, b) => answered(a) - answered(b));
  const asks = new Map(
    view?.questions.map(({ source, prompt }) => [source.id, prompt.text ?? ""]),
  );
  const undone = new Set(events.map((event) => event.kind === "undo" && event.undoes));
  const strands: Strand[] = [];
  // The strand of each event, and of the latest in each thread; each message's thread.
  const strandOf = new Map<string, Strand>();
  const threadOf = new Map<string, string>();

  for (const event of events) {
    if (undone.has(event.id)) continue;
    const { id, seq } = event;
    const at = Date.parse(event.ts);
    const byUser = event.author === "user";
    const strandAt = (key: string, about?: string | null, thread?: string): Strand => {
      const known = strandOf.get(key);
      if (known) return known;
      const task = tasks.get(key);
      const asked = task?.source.kind === "update";
      const ended = (task?.end ?? task?.answer)?.event?.ts;
      const strand: Strand = {
        ...{ id: strands.length, moments: [], work: [], halts: [], asked, thread },
        from: asked ? at : Infinity,
        closed: Infinity,
        element: (thread && strandOf.get(thread)?.element) ?? about ?? null,
        to: ended ? Date.parse(ended) : task?.state === "ended" ? at : Infinity,
      };
      strands.push(strand);
      strandOf.set(key, strand);
      return strand;
    };
    const tell = (
      strand: Strand | undefined,
      mark: Moment["mark"],
      words: string,
      revision?: string,
    ) => strand?.moments.push({ at, mark, words, strand, revision });
    const rest = (strand?: Strand) => {
      const last = strand?.work.at(-1);
      if (last) last.to = Math.min(last.to, at);
    };

    if ("activation" in event && event.activation) {
      // The page changed under what the agent last said it was at work on.
      const lastSaid = (one: Strand) =>
        one.moments.findLast(({ mark }) => mark === "said")?.at ?? 0;
      const inHand = strands
        .filter(({ work }) => work.at(-1)?.to === Infinity)
        .toSorted((a, b) => lastSaid(b) - lastSaid(a))[0];
      const words = `Page changed, r${event.revision}`;
      tell(inHand ?? strandAt(id), "noted", words, event.activation);
    }
    if (event.kind === "comment" || event.kind === "reply") {
      const parent = event.kind === "reply" ? event.parent : id;
      const thread = threadOf.get(parent) ?? parent;
      threadOf.set(id, thread);
      // Messages that wait together share the task of the newest of them.
      const owed = updates.find(
        (task) => task.thread === thread && answered(task) >= seq,
      )?.id;
      const key = owed ?? (byUser || !strandOf.has(thread) ? id : thread);
      const strand = strandAt(key, event.anchor?.element, thread);
      strandOf.set(id, strand).set(thread, strand);
      // A message's widgets follow its first paragraph, as markup.
      const text = (event.text ?? "").split(/\n\s*</)[0]!;
      const words = event.emoji ?? fragmentWords(markdownBodyFragment(text)).trim();
      if (words) tell(strand, byUser ? "asked" : "told", words);
    } else if (event.kind === "action") {
      // Named as Questions names it: by its question, and by the answer's own names.
      const { excerpts, names } = event.facts ?? {};
      const { value, words } = event.detail;
      const chosen = [value].flat().map((one) => {
        const key = String(one);
        return names?.[key] ?? excerpts?.[key];
      });
      const answer =
        event.summary ?? [...chosen, words].flat().filter(Boolean).join(", ");
      const question = asks.get(event.widget) || names?.[event.widget] || "";
      const named = [question, excerptWords(answer, 60)]
        .filter(Boolean)
        .join(question.endsWith("?") ? " " : ": ");
      tell(strandAt(id, event.widget), "picked", named);
    } else if (event.kind === "task") tell(strandAt(id), "noted", event.title);
    else if (event.kind === "delivery" && event.phase === "opened" && !event.reminder)
      for (const taken of new Set(event.events.map((each) => strandOf.get(each))))
        tell(taken, "noted", "Taken up");
    else if (event.kind === "task_status") {
      const strand = strandOf.get(event.item) ?? strandAt(event.item);
      const { state: now, detail } = event;
      if (now === "running") {
        strand.from = Math.min(strand.from, at);
        if (strand.work.at(-1)?.to !== Infinity)
          strand.work.push({ from: at, to: Infinity });
      } else {
        rest(strand);
        // The server keeps no task of a press that a later one replaced.
        if (now in ENDS) strand.to = Math.min(strand.to, at);
      }
      const words = now in ENDS ? ENDS[now as keyof typeof ENDS] : null;
      const mark = now === "running" ? "said" : "noted";
      tell(strand, mark, [words, detail].filter(Boolean).join(": ") || "Put down");
    } else if (event.kind === "handoff") strands.forEach(rest);
    else if (event.kind === "resolve") {
      const strand = strandOf.get(event.thread);
      if (strand && byUser) strand.closed = at;
      tell(strand, "noted", byUser ? "You resolved it" : "Resolved");
    }
  }
  return strands;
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

/** What halted the agent for more than half of `length`. */
const mostly = (halts: readonly Halt[], length: number) => {
  const why = halts.find(
    (one) =>
      sum(halts.map(({ from, to, why }) => (why === one.why ? to - from : 0))) >
      length / 2,
  )?.why;
  return why && { why };
};

/** `rows` are the page's private trace, or null where it has none. */
export function readHistory(
  events: ServedEventsResponse,
  state: ServedState,
  rows: ServedTraceResponse | null,
) {
  const strands = readStrands(events, state);
  const agent = state.agent || "The agent";
  const { away, visits, halts } = readTrace(rows ?? []);
  for (const strand of strands) {
    const { from, to, closed } = strand;
    strand.halts = inside(halts, { from, to: Math.min(to, closed) });
    const told = strand.halts.map((halt) => ({
      ...{ at: halt.from, until: halt.to, mark: "noted" as const, strand },
      words: haltWords(halt, agent),
    }));
    strand.moments.push(...told);
    strand.moments.sort((a, b) => a.at - b.at);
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
    ...inside(visits, ALWAYS).map((visit) => ({ ...visit, together: true })),
  ].toSorted((a, b) => a.from - b.from);
  let last = -Infinity;
  let sitting: (typeof sittings)[number] | undefined;
  for (const { from, to, together } of heard) {
    // A sitting lasts while the user waits and the agent keeps saying what it is doing.
    if (from - last >= PAUSE) sitting = undefined;
    const waited =
      sitting !== undefined &&
      strands.some(
        (one) =>
          one.asked && one.from <= sitting!.to && Math.min(one.to, one.closed) >= from,
      );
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
  const widths = sittings.map((each) => (each.to - each.from) / parts(each, fits));
  // The last mark on a line has room after it for words, where the lines are few.
  const few = count(fits) <= 3;
  const span = Math.max(5 * MINUTE, ...widths) * (few ? 1.22 : 1.02);

  // A wait counts only the sittings in it, so a night costs a request nothing, and
  // ends as the user resolves the thread.
  const within = (a: Stretch) =>
    sum(
      sittings.map((b) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from))),
    );
  const waits = strands
    .filter(({ asked, from, to }) => asked && to > from && to < Infinity)
    .map((strand) => {
      const wait = { from: strand.from, to: Math.min(strand.to, strand.closed) };
      return [strand, within(wait), wait] as const;
    })
    .toSorted((a, b) => a[1] - b[1]);
  const usual = waits[Math.ceil(waits.length / 2) - 1]?.[1] ?? 0;
  // Each wait that is long, or went mostly on a halt: how long it took, and why where a
  // halt says. One still open at a halt has only that.
  const slow = new Map<
    Strand,
    { readonly took?: number; readonly why?: Halt["why"] }
  >();
  for (const [strand, took, { from, to }] of waits) {
    const halted = mostly(strand.halts, to - from);
    if (took >= Math.max(MINUTE, halted ? 0 : 3 * usual))
      slow.set(strand, { took, ...halted });
  }
  for (const strand of strands) {
    const last = strand.halts.at(-1);
    if (strand.asked && last?.to === Infinity) slow.set(strand, { why: last.why });
  }

  const aloneIn = (after: number, until: number) => {
    const marks = moments.filter(
      ({ at, mark, revision }) =>
        at > after && at < until && (mark === "said" || revision),
    );
    const [from, to] = [marks[0]?.at ?? 0, marks.at(-1)?.at ?? 0];
    const how = { alone: true, continues: false };
    return to - from < PAUSE
      ? []
      : [lineOf({ from, to }, to - from, marks, [], () => false, how)];
  };
  const lines = sittings.flatMap((sitting, index) => {
    const { from, to } = sitting;
    const cuts = parts(sitting, fits);
    const each = (to - from) / cuts;
    const drawn = Array.from({ length: cuts }, (_, part) => {
      const cut = { from: from + part * each, to: from + (part + 1) * each };
      const last = part === cuts - 1;
      const marks = moments.filter(
        ({ at }) => at >= cut.from && (last ? at <= to : at < cut.to),
      );
      const labelled = (moment: Moment, order: number) =>
        few || (!part && !order) || slow.has(moment.strand);
      const how = { alone: false, continues: part > 0 };
      return lineOf(cut, span, marks, strands, labelled, how);
    });
    return [...drawn, ...aloneIn(to, sittings[index + 1]?.from ?? Infinity)];
  });
  lines.unshift(...aloneIn(-Infinity, sittings[0]?.from ?? Infinity));
  const revisions = moments.filter(({ revision }) => revision);
  return { lines, sittings, span, strands, waits, usual, slow, revisions, agent, away };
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
