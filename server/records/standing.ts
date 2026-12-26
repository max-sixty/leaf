/**
 * Unified standing vocabulary for questions, tasks, deliveries, and threads.
 *
 * Pure TypeScript functions with zero I/O or mutable state.
 */
import { Predicate } from "effect";
import type {
  ServedEventReference,
  ServedOutcome,
  ServedRecordState,
  ServedSubject,
  ServedWorkReason,
} from "../../browser/types/contract";

/** `Omit` of each member of a union, rather than of what the members share. */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

export type Actor = "user" | "agent" | null;
export type StandingState = ServedRecordState;

export interface Standing {
  readonly next_actor: Actor;
  readonly state: ServedRecordState;
  readonly reason: ServedWorkReason;
  readonly outcome: ServedOutcome;
}

export interface WorkRecord extends Standing {
  readonly id: string;
  readonly source: Readonly<{
    readonly kind: string;
    readonly id: string;
    readonly tag?: string;
    readonly subject?: ServedSubject;
  }>;
  readonly thread: string | null;
  readonly message: string | null;
  readonly prompt: Readonly<{
    readonly text: string | null;
    readonly target: string | null;
  }>;
  readonly answer: Readonly<{
    readonly value: unknown;
    readonly words?: ReadonlyArray<string>;
    readonly event: ServedEventReference | null;
  }> | null;
  readonly end: Readonly<{
    readonly detail: string | null;
    readonly event: Readonly<{
      readonly id: string;
      readonly seq: number;
      readonly ts: string;
      readonly author: string;
    }>;
  }> | null;
  readonly taken_in?: boolean;
  readonly seq?: number;
}

export interface RecordCollection<T extends WorkRecord = WorkRecord> {
  readonly all: ReadonlyArray<T>;
  readonly user: ReadonlyArray<T>;
  readonly unanswered: ReadonlyArray<T>;
}

const STATE_RANK: Readonly<Record<string, number>> = {
  ended: 0,
  later: 1,
  on_hold: 1,
  waiting: 2,
  stalled: 3,
  running: 4,
};

/** Reasons that only a user nudge moves: an update's task no turn is left to answer. */
export const STRANDED: ReadonlySet<string> = new Set(["stopped", "undelivered"]);

/** Sources that open a task on the agent's side; any other source asks a question. */
const TASK_SOURCES: ReadonlySet<string> = new Set(["update", "task"]);

export const isTask = (
  record: Readonly<{ readonly source: Readonly<{ readonly kind: string }> }>,
): boolean => TASK_SOURCES.has(record.source.kind);

export const on = (actor: Actor): Standing => ({
  next_actor: actor,
  state: "waiting",
  reason: null,
  outcome: null,
});

export const ended = (outcome: "done" | "failed" | "dropped"): Standing => ({
  next_actor: null,
  state: "ended",
  reason: null,
  outcome,
});

export const isOpen = (record: Readonly<{ readonly state: string }>): boolean =>
  record.state !== "ended";

export const eventReference = (
  event:
    | Readonly<{
        readonly id: string;
        readonly kind: string;
        readonly seq: number;
        readonly ts: string;
        readonly author: string;
      }>
    | null
    | undefined,
): ServedEventReference | null =>
  event === null || event === undefined
    ? null
    : {
        id: event.id,
        kind: event.kind,
        seq: event.seq,
        ts: event.ts,
        author: event.author,
      };

export const collection = <T extends WorkRecord>(
  records: ReadonlyArray<T>,
): RecordCollection<T> => ({
  all: records,
  user: records.filter((record) => record.next_actor === "user"),
  unanswered: records.filter((record) => isOpen(record)),
});

export const answered = (
  record: Readonly<{
    readonly state: string;
    readonly outcome: string | null;
    readonly end: unknown;
  }>,
): boolean =>
  record.state === "ended" && record.outcome === "done" && record.end === null;

export const strength = (
  standing: Readonly<{ readonly state: string; readonly taken_in?: unknown }>,
): readonly [number, number] => [
  STATE_RANK[standing.state] ?? 0,
  standing.taken_in ? 1 : 0,
];

export const compareTuples = (
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>,
): number => {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = a[i]! - b[i]!;
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
};

const leadingKey = (record: WorkRecord): ReadonlyArray<number> => {
  const isUser = record.next_actor === "user";
  const [stateRank, takenIn] = strength(record);
  const seq = Predicate.isNumber(record.seq) ? record.seq : 0;
  return [
    isUser ? 1 : 0,
    isUser ? (isTask(record) ? 0 : 1) : record.source.kind === "update" ? 1 : 0,
    isTask(record) ? 1 : 0,
    stateRank,
    takenIn,
    seq,
  ];
};

/**
 * The open record that speaks for a place holding `records`, or `null`.
 */
export const leading = <T extends WorkRecord>(records: ReadonlyArray<T>): T | null => {
  let best: T | null = null;
  let bestKey: ReadonlyArray<number> | null = null;
  for (const record of records) {
    if (record.next_actor === null) continue;
    const key = leadingKey(record);
    if (best === null || bestKey === null || compareTuples(key, bestKey) > 0) {
      best = record;
      bestKey = key;
    }
  }
  return best;
};
