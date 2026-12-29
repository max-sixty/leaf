/**
 * Own tasks, update tasks, starts, and answer addressing (`TaskReading`).
 *
 * Pure TypeScript folds with zero I/O, zero Effect services, and zero in-place
 * mutation of shared readings.
 */
import type { Types } from "effect";
import { quotePath } from "../source/urls";
import { sessionKey } from "../storage/state-home";
import type { EventMap, EventRecord } from "./events";
import type {
  ServedEventReference,
  ServedOwnTaskSource,
  ServedStart,
  ServedSubject,
  ServedUpdateTaskSource,
} from "./served-readings";
import {
  type Actor,
  type WorkRecord,
  ended,
  eventReference,
  isOpen,
  on,
} from "./standing";
import { threadNames } from "./threads";

export type TaskSubject = ServedSubject;

interface TaskEnd {
  readonly detail: string | null;
  readonly event: {
    readonly id: string;
    readonly seq: number;
    readonly ts: string;
    readonly author: string;
  };
}

export interface OwnTaskRecord extends WorkRecord {
  readonly source: ServedOwnTaskSource;
  readonly thread: string | null;
  readonly message: null;
  readonly answer: null;
  readonly end: TaskEnd | null;
  readonly waiting_on: string | null;
  readonly gates: ReadonlyArray<string>;
  readonly start: ServedStart | null;
  readonly seq: number;
  readonly ts: string;
  readonly agent: string | null;
  readonly session: string | null;
  readonly revision: number | null;
  readonly leading: string | null;
  readonly steps: ReadonlyArray<string>;
}

export interface UpdateTaskRecord extends WorkRecord {
  readonly source: ServedUpdateTaskSource;
  readonly thread: string | null;
  readonly message: string | null;
  readonly answer: {
    readonly value: null;
    readonly event: ServedEventReference | null;
  } | null;
  readonly end: TaskEnd | null;
  readonly taken_in: boolean;
  readonly workflow: string | null;
}

export type AnswerAddress =
  | { readonly kind: "status"; readonly action: string; readonly ref?: string }
  | {
      readonly kind: "reply";
      readonly parent: string;
      readonly responds: string;
      readonly ref?: string;
    };

export const opensOwnTask = (event: EventRecord): boolean =>
  event.kind === "task" || (event.kind === "reply" && event.task !== undefined);

const ownTaskReading = (
  event: EventRecord,
  threads: ReadonlyMap<string, string>,
): EventMap["task"] | null => {
  if (event.kind === "task") return event;
  if (event.kind !== "reply" || event.task === undefined) return null;
  const task = event.task;
  return {
    attention: event.attention,
    id: event.id,
    ts: event.ts,
    author: "agent",
    kind: "task",
    seq: event.seq,
    subject: { kind: "thread", id: threads.get(event.id) ?? "" },
    title: task.title,
    ...(event.revision !== undefined ? { revision: event.revision } : {}),
    ...(event.agent !== undefined ? { agent: event.agent } : {}),
    ...(event.session !== undefined ? { session: event.session } : {}),
    ...(task.state !== undefined ? { state: task.state } : {}),
    ...(task.waiting_on !== undefined ? { waiting_on: task.waiting_on } : {}),
    ...(task.gates !== undefined ? { gates: task.gates } : {}),
    ...(event.parent_task !== undefined ? { parent_task: event.parent_task } : {}),
  };
};

/** The item whose work an event starts, as a start or in the reply that starts it. */
export const startedItem = (
  event:
    | Pick<EventMap["start"], "kind" | "item">
    | Pick<EventMap["reply"], "kind" | "start">
    | { readonly kind: Exclude<EventRecord["kind"], "start" | "reply"> },
): string | undefined =>
  event.kind === "start"
    ? event.item
    : event.kind === "reply"
      ? event.start?.item
      : undefined;

const startReading = (event: EventRecord): ServedStart | null => {
  const item = startedItem(event);
  if (item === undefined || (event.kind !== "start" && event.kind !== "reply")) {
    return null;
  }
  return {
    id: event.id,
    item,
    text: event.text ?? "",
    seq: event.seq,
    ts: event.ts,
    agent: event.agent ?? null,
    session: event.session ?? null,
    turn: event.turn ?? null,
  };
};

const itemStarts = (events: ReadonlyArray<EventRecord>): Map<string, ServedStart> => {
  const starts = new Map<string, ServedStart>();
  for (const event of events) {
    const start = startReading(event);
    if (start !== null) {
      starts.set(start.item, start);
    } else if (event.kind === "task_status") {
      starts.delete(event.item);
    } else if (event.kind === "handover") {
      starts.clear();
    }
  }
  return starts;
};

export const lastStart = (
  events: ReadonlyArray<EventRecord>,
  session: string | null | undefined,
): string | null => {
  const wanted = session ?? null;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if ((event.session ?? null) === wanted && startedItem(event) !== undefined) {
      return event.ts ?? null;
    }
  }
  return null;
};

export const updateTask = (
  source: string,
  subject: TaskSubject,
  thread: string | null,
  message: string | null,
  options: {
    readonly nextActor: Actor;
    readonly answer?: EventRecord | null;
    /** What the press that gave the work says, by which the user knows it. */
    readonly says?: string | undefined;
  },
): UpdateTaskRecord => {
  const answer = options.answer ?? null;
  const target = "id" in subject ? subject.id : null;
  return {
    id: source,
    source: { kind: "update", id: source, subject },
    thread,
    message,
    prompt: { text: options.says ?? null, target },
    answer: answer !== null ? { value: null, event: eventReference(answer) } : null,
    end: null,
    ...(answer !== null ? ended("done") : on(options.nextActor)),
    taken_in: answer !== null,
    workflow: null,
  };
};

export const answerAddress = (record: UpdateTaskRecord): AnswerAddress => {
  const source = record.source;
  if (record.thread === null) {
    return { kind: "status", action: source.id };
  }
  return {
    kind: "reply",
    parent:
      source.subject.kind === "thread"
        ? (record.message ?? record.thread)
        : record.thread,
    responds: source.id,
  };
};

/**
 * `quotePath` for `answerRef` keys, also encoding the characters `encodeURIComponent`
 * leaves that a shell reads, since an agent pastes the key into a command.
 */
const quoteForShell = (value: string): string =>
  quotePath(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export const answerRef = (
  pageDir: string,
  inputId: string,
  owner: string | null | undefined,
): string =>
  `${inputId}:${sessionKey(owner ?? "").slice(0, 8)}:${quoteForShell(pageDir)}`;

const makeTaskEnd = (event: EventRecord, detail: string | null): TaskEnd => ({
  detail,
  event: {
    id: event.id,
    seq: event.seq,
    ts: event.ts,
    author: event.author,
  },
});

type MutableOwnTask = Types.Mutable<OwnTaskRecord>;

export class TaskReading {
  readonly events: ReadonlyArray<EventRecord>;
  private _starts: Map<string, ServedStart> | undefined;
  private _ownTasks: ReadonlyArray<OwnTaskRecord> | undefined;

  constructor(events: ReadonlyArray<EventRecord>) {
    this.events = events;
  }

  get starts(): ReadonlyMap<string, ServedStart> {
    return (this._starts ??= itemStarts(this.events));
  }

  get ownTasks(): ReadonlyArray<OwnTaskRecord> {
    if (this._ownTasks !== undefined) return this._ownTasks;
    const ownTasks = new Map<string, MutableOwnTask>();
    const threads = threadNames(this.events);
    const activeStarts = this.starts;

    for (const event of this.events) {
      const opened = ownTaskReading(event, threads);
      if (opened !== null) {
        const subject = opened.subject;
        const start = activeStarts.get(opened.id);
        ownTasks.set(opened.id, {
          id: opened.id,
          source: { kind: "task", id: opened.id, subject },
          thread: subject.kind === "thread" ? subject.id : null,
          message: null,
          prompt: {
            text: opened.title ?? null,
            target: "id" in subject ? subject.id : null,
          },
          answer: null,
          end: null,
          ...on("agent"),
          state: opened.state ?? "waiting",
          waiting_on: opened.waiting_on ?? null,
          gates: opened.gates !== undefined ? [...opened.gates] : [],
          start: start ?? null,
          seq: opened.seq,
          ts: opened.ts,
          agent: opened.agent ?? null,
          session: opened.session ?? null,
          revision: opened.revision ?? null,
          leading: null,
          steps: [],
        });
        continue;
      }

      const start = startReading(event);
      if (start !== null) {
        const task = ownTasks.get(start.item);
        if (task !== undefined) {
          task.state = "waiting";
          task.waiting_on = null;
        }
        continue;
      }

      if (event.kind === "task_status") {
        const task = ownTasks.get(event.item);
        if (task !== undefined) {
          task.waiting_on = event.waiting_on ?? null;
          if (
            event.state === "done" ||
            event.state === "failed" ||
            event.state === "dropped"
          ) {
            Object.assign(task, ended(event.state));
            task.end = makeTaskEnd(event, event.detail ?? null);
          } else {
            task.state = event.state;
            if (Object.hasOwn(event, "gates") && event.gates !== undefined) {
              task.gates = [...event.gates];
            }
          }
        }
      }
    }

    this._ownTasks = [...ownTasks.values()];
    return this._ownTasks;
  }

  get openOwnTasks(): ReadonlyArray<OwnTaskRecord> {
    return this.ownTasks.filter((task) => isOpen(task));
  }
}

export const ownTaskIds = (events: ReadonlyArray<EventRecord>): Set<string> => {
  const ids = new Set<string>();
  for (const event of events) {
    if (opensOwnTask(event)) ids.add(event.id);
  }
  return ids;
};
