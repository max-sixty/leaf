/** `leaf task {create, status}` CLI subcommands. */
import { Effect, type FileSystem, Option, type Path, type PlatformError } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { Harnesses } from "../agents/harnesses/index";
import { LiveAgentsLayer } from "../agents/live-layer";
import { PAGE_SUBJECT, newEventId, pageSubject, taskFields } from "../agents/page-ops";
import { Presence } from "../agents/presence";
import { Sessions } from "../agents/sessions";
import { resultCommand } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { withActivatedPage } from "../records/activation";
import { EventRecord } from "../records/events";
import type { EventRefusedError } from "../records/findings";
import type { DuplicateEventIdError } from "../records/transaction";
import { collapse } from "../source/passages";
import { resolvePageDir } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";

const CREATE_STATUSES = ["waiting", "running", "later", "on_hold"] as const;
type CreateStatus = (typeof CREATE_STATUSES)[number];

const TASK_STATUSES = [
  "running",
  "waiting",
  "later",
  "on_hold",
  "done",
  "failed",
  "dropped",
] as const;
type TaskStatus = (typeof TASK_STATUSES)[number];

const OPEN_STATUSES: ReadonlySet<string> = new Set([
  "running",
  "waiting",
  "later",
  "on_hold",
]);

const validateTaskText = (
  status: string,
  text: string | undefined,
  prefix = "",
): Effect.Effect<void, RefusedError> => {
  if ((status === "running" || status === "on_hold") && text === undefined) {
    return Effect.fail(
      new RefusedError({
        reason: `${prefix}${status} requires --text`,
        exitCode: 2,
      }),
    );
  }
  if ((status === "waiting" || status === "later") && text !== undefined) {
    return Effect.fail(
      new RefusedError({
        reason: `${prefix}${status} does not take --text`,
        exitCode: 2,
      }),
    );
  }
  return Effect.void;
};

type TaskCmdError =
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

const buildStartEvent = (
  item: string,
  text: string,
  identity: Readonly<{ readonly agent: string; readonly session?: string }> | undefined,
  turn: string | null,
): Readonly<Record<string, unknown>> => ({
  kind: "start",
  author: "agent",
  ...(identity ?? {}),
  ...(turn !== null ? { turn } : {}),
  item,
  text: collapse(text),
});

/** Create an own task on `pageDir`. */
const cmdTaskCreate = Effect.fn("task.cmdCreate")(function* (
  pageDir: string,
  subject: string,
  title: string,
  options?: {
    readonly status?: CreateStatus | undefined;
    readonly text?: string | undefined;
    readonly gates?: ReadonlyArray<string> | undefined;
    readonly parent?: string | undefined;
  },
): Effect.fn.Return<
  EventRecord,
  TaskCmdError,
  FileSystem.FileSystem | Path.Path | FileLock | Presence | Harnesses | Sessions
> {
  const status = options?.status ?? "waiting";
  yield* validateTaskText(status, options?.text, "--status ");

  const presence = yield* Presence;
  const harnesses = yield* Harnesses;
  const sessions = yield* Sessions;

  const identity = yield* harnesses.messageIdentity;
  const turn = yield* sessions.actingTurn(identity?.session);

  return yield* withActivatedPage(pageDir, ({ tx, activeReading }) =>
    Effect.gen(function* () {
      let named: Readonly<{ readonly kind: string; readonly id?: string }> | undefined;
      if (subject === PAGE_SUBJECT) {
        named = { kind: "page" };
      } else {
        const { work } = yield* presence.readWork(tx.pageDir, tx.events, {
          preloaded: activeReading,
        });
        named = pageSubject(work, subject) ?? { kind: "element", id: subject };
      }

      const stateField =
        status === "waiting" || status === "running" ? undefined : status;
      const taskEvent: Record<string, unknown> = {
        kind: "task",
        author: "agent",
        ...(identity ?? {}),
        subject: named,
        title: collapse(title),
        ...taskFields(
          stateField,
          status === "running" ? undefined : options?.text,
          options?.gates,
        ),
        ...(options?.parent !== undefined ? { parent_task: options.parent } : {}),
      };

      if (status === "running") {
        const taskId = newEventId(tx.events);
        taskEvent["id"] = taskId;
        const [record] = yield* tx.appendAllAdmitted([
          taskEvent,
          buildStartEvent(taskId, options!.text!, identity, turn),
        ]);
        return record!;
      }

      const { record } = yield* tx.appendAdmitted(taskEvent);
      return record;
    }),
  );
});

/** Update an open task or widget answer status on `pageDir`. */
const cmdTaskStatus = Effect.fn("task.cmdStatus")(function* (
  pageDir: string,
  item: string,
  status: TaskStatus,
  options?: {
    readonly text?: string | undefined;
    readonly gates?: ReadonlyArray<string> | undefined;
  },
): Effect.fn.Return<
  EventRecord,
  TaskCmdError,
  FileSystem.FileSystem | Path.Path | FileLock | Harnesses | Sessions
> {
  yield* validateTaskText(status, options?.text);
  if (options?.gates && options.gates.length > 0 && !OPEN_STATUSES.has(status)) {
    return yield* new RefusedError({
      reason: `--gates is only used with running, waiting, later, or on_hold, not ${status}`,
      exitCode: 2,
    });
  }

  const harnesses = yield* Harnesses;
  const sessions = yield* Sessions;

  const identity = yield* harnesses.messageIdentity;
  const turn = yield* sessions.actingTurn(identity?.session);

  return yield* withActivatedPage(pageDir, ({ tx }) =>
    Effect.gen(function* () {
      if (status === "running") {
        const startEv = buildStartEvent(item, options!.text!, identity, turn);
        if (options?.gates && options.gates.length > 0) {
          const [, startRecord] = yield* tx.appendAllAdmitted([
            {
              kind: "task_status",
              author: "agent",
              ...(identity ?? {}),
              item,
              ...taskFields("waiting", undefined, options.gates),
            },
            startEv,
          ]);
          return startRecord!;
        }
        const { record } = yield* tx.appendAdmitted(startEv);
        return record;
      }

      const { record } = yield* tx.appendAdmitted({
        kind: "task_status",
        author: "agent",
        ...(identity ?? {}),
        item,
        ...taskFields(status, options?.text, options?.gates),
      });
      return record;
    }),
  );
});

const parseCreateStatus = (raw: string): Effect.Effect<CreateStatus, RefusedError> =>
  (CREATE_STATUSES as ReadonlyArray<string>).includes(raw)
    ? Effect.succeed(raw as CreateStatus)
    : Effect.fail(
        new RefusedError({
          reason: `invalid --status ${JSON.stringify(raw)}; expected one of ${CREATE_STATUSES.join(", ")}`,
          exitCode: 2,
        }),
      );

const parseTaskStatus = (raw: string): Effect.Effect<TaskStatus, RefusedError> =>
  (TASK_STATUSES as ReadonlyArray<string>).includes(raw)
    ? Effect.succeed(raw as TaskStatus)
    : Effect.fail(
        new RefusedError({
          reason: `invalid status ${JSON.stringify(raw)}; expected one of ${TASK_STATUSES.join(", ")}`,
          exitCode: 2,
        }),
      );

const taskCreateCommand = resultCommand(
  "create",
  {
    page: Argument.String("page"),
    subject: Argument.String("subject"),
    title: Flag.String("title").pipe(
      Flag.withDescription("what you will do, in a few words"),
    ),
    status: Flag.String("status").pipe(
      Flag.withDefault("waiting"),
      Flag.withDescription("where it starts, as `leaf task status` has it"),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription(
          "what you are doing (required with running) or waiting on (required with on_hold)",
        ),
      ),
    ),
    gates: Flag.String("gates").pipe(
      Flag.withMetavar("widget:ID"),
      Flag.atLeast(0),
      Flag.withDescription(
        "keep widget ID's question out of Questions until this task ends",
      ),
    ),
    parent: Flag.optional(
      Flag.String("parent").pipe(
        Flag.withMetavar("ID"),
        Flag.withDescription("the task of yours this one is a step of"),
      ),
    ),
  },
  EventRecord,
  ({ gates, page, parent, status, subject, text, title }) =>
    Effect.gen(function* () {
      const parsedStatus = yield* parseCreateStatus(status);
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdTaskCreate(pageDir, subject, title, {
        status: parsedStatus,
        text: Option.getOrUndefined(text),
        gates,
        parent: Option.getOrUndefined(parent),
      }).pipe(
        Effect.catchTags({
          EventRefusedError: (err) =>
            Effect.fail(new RefusedError({ reason: err.message })),
          DuplicateEventIdError: (err) =>
            Effect.fail(new RefusedError({ reason: err.message })),
        }),
      );
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Open a task of yours about SUBJECT: a thread, element id, or `page`.",
  ),
  Command.withShortDescription("Create a task of yours."),
);

const taskStatusCommand = resultCommand(
  "status",
  {
    page: Argument.String("page"),
    item: Argument.String("id"),
    status: Argument.String("status").pipe(
      Argument.withDescription(
        "running, waiting, later, on_hold, done, failed, or dropped",
      ),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription(
          "a line the user reads (required with running or on_hold; optional detail with done/failed/dropped)",
        ),
      ),
    ),
    gates: Flag.String("gates").pipe(
      Flag.withMetavar("widget:ID"),
      Flag.atLeast(0),
      Flag.withDescription(
        "keep widget ID's question out of Questions until the task ends",
      ),
    ),
  },
  EventRecord,
  ({ gates, item, page, status, text }) =>
    Effect.gen(function* () {
      const parsedStatus = yield* parseTaskStatus(status);
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdTaskStatus(pageDir, item, parsedStatus, {
        text: Option.getOrUndefined(text),
        gates,
      }).pipe(
        Effect.catchTags({
          EventRefusedError: (err) =>
            Effect.fail(new RefusedError({ reason: err.message })),
          DuplicateEventIdError: (err) =>
            Effect.fail(new RefusedError({ reason: err.message })),
        }),
      );
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Update task ID's status (running, waiting, later, on_hold, done, failed, dropped).",
  ),
  Command.withShortDescription("Update a task's status."),
);

export const taskCommand = Command.make("task").pipe(
  Command.withDescription("Create tasks and update the status of tasks on your list."),
  Command.withShortDescription("Create tasks and update work status."),
  Command.withSubcommands([taskCreateCommand, taskStatusCommand]),
);
