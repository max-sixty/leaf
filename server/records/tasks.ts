/**
 * Own tasks, update tasks, starts, and answer addressing (`TaskReading`).
 *
 * Pure TypeScript folds with zero I/O, zero Effect services, and zero in-place
 * mutation of shared readings.
 */
import type { Types } from "effect";
import { ended, on } from "../../browser/runtime/shared/work-status";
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
import { type Actor, type WorkRecord, eventReference, isOpen } from "./work-status";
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
  readonly detail: string | null;
  readonly blocks: ReadonlyArray<string>;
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
  readonly delivered: boolean;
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
    ...(task.detail !== undefined ? { detail: task.detail } : {}),
    ...(task.blocks !== undefined ? { blocks: task.blocks } : {}),
    ...(event.parent_task !== undefined ? { parent_task: event.parent_task } : {}),
  };
};

const startEntry = (event: EventRecord): readonly [string, string | null] | null => {
  if (event.kind === "task_status" && event.state === "running") {
    return [event.item, event.detail ?? null];
  }
  if (event.kind === "task" && event.state === "running") {
    return [event.id, event.detail ?? null];
  }
  if (event.kind === "reply") {
    if (event.task?.state === "running") return [event.id, event.task.detail ?? null];
    if (event.start !== undefined) return [event.start.item, event.text ?? null];
  }
  return null;
};

/** The item whose work an event starts, if any. */
export const startedItem = (event: EventRecord): string | undefined =>
  startEntry(event)?.[0];

const startReading = (event: EventRecord): ServedStart | null => {
  const entry = startEntry(event);
  if (entry === null) return null;
  const [item, text] = entry;
  return {
    id: event.id,
    item,
    text,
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
    } else if (event.kind === "handoff") {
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
    readonly summary?: string | undefined;
  },
): UpdateTaskRecord => {
  const answer = options.answer ?? null;
  const target = "id" in subject ? subject.id : null;
  return {
    id: source,
    source: { kind: "update", id: source, subject },
    thread,
    message,
    prompt: { text: options.summary ?? null, target },
    answer: answer !== null ? { value: null, event: eventReference(answer) } : null,
    end: null,
    ...(answer !== null ? ended("done") : on(options.nextActor)),
    delivered: answer !== null,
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
          state: opened.state === "running" ? "waiting" : (opened.state ?? "waiting"),
          detail: opened.state === "running" ? null : (opened.detail ?? null),
          blocks: opened.blocks !== undefined ? [...opened.blocks] : [],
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

      if (event.kind === "reply" && event.start !== undefined) {
        const task = ownTasks.get(event.start.item);
        if (task !== undefined) {
          task.state = "waiting";
          task.detail = null;
        }
        continue;
      }

      if (event.kind === "task_status") {
        const task = ownTasks.get(event.item);
        if (task !== undefined) {
          if (
            event.state === "done" ||
            event.state === "failed" ||
            event.state === "dropped"
          ) {
            task.detail = null;
            Object.assign(task, ended(event.state));
            task.end = makeTaskEnd(event, event.detail ?? null);
          } else {
            task.state = event.state === "running" ? "waiting" : event.state;
            task.detail = event.state === "running" ? null : (event.detail ?? null);
            if (Object.hasOwn(event, "blocks") && event.blocks !== undefined) {
              task.blocks = [...event.blocks];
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
