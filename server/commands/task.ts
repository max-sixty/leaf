/** `leaf task {create, status}` CLI subcommands. */
import { Effect, type FileSystem, Option, type Path, type PlatformError } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { Harnesses } from "../agents/harnesses/index";
import { LiveAgentsLayer } from "../agents/live-layer";
import {
  PAGE_SUBJECT,
  agentFindings,
  changedMeanwhile,
  pageSubject,
  refusedFromFindings,
  taskFields,
} from "../agents/page-ops";
import { Presence } from "../agents/presence";
import { Sessions } from "../agents/sessions";
import { writablePageDir } from "../pages/renewal";
import { noteFindings, resultCommand } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { shellJoin } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { EventRecord } from "../records/events";
import { namedQuestion } from "../records/questions";
import { collapse } from "../source/passages";
import type { RevisionCache } from "../source/revisions";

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

type TaskCmdError =
  | RefusedError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

/** Create an own task on `pageDir`. */
export const cmdTaskCreate = Effect.fn("task.cmdCreate")(function* (
  pageDir: string,
  subject: string,
  title: string,
  options?: {
    readonly status?: CreateStatus | undefined;
    readonly text?: string | undefined;
    readonly blocks?: ReadonlyArray<string> | undefined;
    readonly parent?: string | undefined;
  },
): Effect.fn.Return<
  EventRecord,
  TaskCmdError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | Presence
  | Harnesses
  | Sessions
> {
  const status = options?.status ?? "waiting";

  const presence = yield* Presence;
  const harnesses = yield* Harnesses;
  const sessions = yield* Sessions;

  const identity = yield* harnesses.messageIdentity;
  const turn = yield* sessions.actingTurn(identity?.session);

  return yield* withActivatedPage(pageDir, ({ tx, activeReading }) =>
    Effect.gen(function* () {
      const { work } = yield* presence.readWork(tx.pageDir, tx.events, {
        preloaded: activeReading,
      });
      const named =
        subject === PAGE_SUBJECT ? { kind: "page" } : pageSubject(work, subject);
      if (named === undefined) {
        return yield* refusedFromFindings([
          agentFindings.unknownSubject(subject, PAGE_SUBJECT),
        ]);
      }

      const { record } = yield* tx.appendAdmitted({
        kind: "task",
        author: "agent",
        ...(identity ?? {}),
        ...(turn !== null ? { turn } : {}),
        subject: named,
        title: collapse(title),
        ...taskFields(
          status === "waiting" ? undefined : status,
          options?.text,
          options?.blocks,
        ),
        ...(options?.parent !== undefined ? { parent_task: options.parent } : {}),
      });

      const standing = work.durable.questions.all.filter(
        (question) =>
          question.next_actor === "user" && !options?.blocks?.includes(question.id),
      );
      if (standing.length > 0) {
        const again = [
          "leaf",
          "task",
          "status",
          tx.pageDir,
          record.id,
          status,
          ...(options?.text === undefined ? [] : ["--text", options.text]),
          // `task status` replaces a task's blocks, so the command repeats those it has.
          ...(options?.blocks ?? []).flatMap((id) => ["--blocks", id]),
        ];
        yield* noteFindings(
          agentFindings.openQuestions(shellJoin(...again), standing.map(namedQuestion)),
        );
      }
      return record;
    }),
  );
});

/** Update an open task or widget answer status on `pageDir`. */
export const cmdTaskStatus = Effect.fn("task.cmdStatus")(function* (
  pageDir: string,
  item: string,
  status: TaskStatus,
  options?: {
    readonly text?: string | undefined;
    readonly blocks?: ReadonlyArray<string> | undefined;
  },
): Effect.fn.Return<
  EventRecord,
  TaskCmdError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | Presence
  | Harnesses
  | Sessions
> {
  if ((status === "failed" || status === "dropped") && options?.text === undefined) {
    return yield* new RefusedError({
      reason: `${status} requires --text`,
      exitCode: 2,
    });
  }
  if (options?.blocks && options.blocks.length > 0 && !OPEN_STATUSES.has(status)) {
    return yield* new RefusedError({
      reason: `--blocks is only used with running, waiting, later, or on_hold, not ${status}`,
      exitCode: 2,
    });
  }

  const harnesses = yield* Harnesses;
  const sessions = yield* Sessions;
  const presence = yield* Presence;

  const identity = yield* harnesses.messageIdentity;
  const turn = yield* sessions.actingTurn(identity?.session);

  return yield* withActivatedPage(
    pageDir,
    ({ tx, activation, activeReading, checked }) =>
      Effect.gen(function* () {
        if (status === "done" && activation.error !== null) {
          return yield* refusedFromFindings([
            agentFindings.invalidSource("mark this done", activation.error),
          ]);
        }
        const { work } = yield* presence.readWork(tx.pageDir, tx.events, {
          preloaded: activeReading,
        });
        const meanwhile = changedMeanwhile(tx.pageDir, work);
        const { record } = yield* tx.appendAdmitted({
          kind: "task_status",
          author: "agent",
          ...(identity ?? {}),
          ...(turn !== null ? { turn } : {}),
          item,
          ...taskFields(status, options?.text, options?.blocks),
        });
        yield* noteFindings(...(checked?.broken ?? []), ...meanwhile);
        return record;
      }),
  );
});

const taskCreateCommand = resultCommand(
  "create",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    subject: Argument.String("subject").pipe(
      Argument.withDescription("The id of a thread or an element, or `page`."),
    ),
    title: Flag.String("title").pipe(
      Flag.withDescription("what you will do, in a few words (required)"),
    ),
    status: Flag.Literals("status", CREATE_STATUSES).pipe(
      Flag.withDefault("waiting"),
      Flag.withDescription("where it starts, as `leaf task status` has it"),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription(
          "optional line the user reads (such as what you are doing with running, or what the task waits on with on_hold, shown after “Waiting on”)",
        ),
      ),
    ),
    blocks: Flag.String("blocks").pipe(
      Flag.withMetavar("ID"),
      Flag.atLeast(0),
      Flag.withDescription(
        "keep question ID out of Questions until this task ends; repeat for more",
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
  ({ blocks, page, parent, status, subject, text, title }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      return yield* cmdTaskCreate(pageDir, subject, title, {
        status,
        text: Option.getOrUndefined(text),
        blocks,
        parent: Option.getOrUndefined(parent),
      });
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Open a task of yours about SUBJECT: the id of a thread or an element, or `page` for the whole page. The printed `id` names it from then on.\n\n" +
      "A reply in its thread doesn't end it; `leaf task status` does. For work in several steps, open a task for the whole of it, then each step with its id as --parent, and the questions it asks with --parent on `leaf thread`. The user sees them together under its title, with how many are done. Ending it ends none of them.",
  ),
  Command.withShortDescription("Create a task of yours."),
);

const taskStatusCommand = resultCommand(
  "status",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    item: Argument.String("id").pipe(
      Argument.withDescription("The id of a task you opened, or of an update."),
    ),
    status: Argument.Literals("status", TASK_STATUSES).pipe(
      Argument.withDescription(
        "running, waiting, later, on_hold, done, failed, or dropped",
      ),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription(
          "a line the user reads: required with failed and dropped (why it ended); optional with running (what you are doing), on_hold (what it waits on, shown after “Waiting on”), done (where the result is; shown in Tasks, not in the thread), waiting, or later",
        ),
      ),
    ),
    blocks: Flag.String("blocks").pipe(
      Flag.withMetavar("ID"),
      Flag.atLeast(0),
      Flag.withDescription(
        "with running, waiting, later, or on_hold: keep question ID out of Questions until the task ends, in place of any named before; repeat for more",
      ),
    ),
  },
  EventRecord,
  ({ blocks, item, page, status, text }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      return yield* cmdTaskStatus(pageDir, item, status, {
        text: Option.getOrUndefined(text),
        blocks,
      });
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Say where task ID stands.\n\n" +
      "running                  you are on it\n" +
      "waiting                  to do, not started\n" +
      "later                    put off, with no reminders\n" +
      "on_hold                  waits on something you don't control, with no reminders\n" +
      "done, failed, dropped    ended for good; done is refused while index.html is invalid\n\n" +
      "ID is a task you opened, or the id of an update from the user. A message of theirs you owe an answer takes only running, since `leaf thread reply` ends it; a press on a page widget takes running and done. A status replaces the one before, its --text included.",
  ),
  Command.withShortDescription("Update a task's status."),
);

export const taskCommand = Command.make("task").pipe(
  Command.withDescription(
    "Create tasks and update the status of tasks on your list.\n\n" +
      'Your list, Tasks, holds each update you owe an answer and each task you opened. What waits on the user is a question, never a task: ask it with `leaf thread create --question` or a widget. The Leaf skill\'s references/conversation-loop.md, "Long-running work" and "Questions and Tasks", says when to use each.',
  ),
  Command.withShortDescription("Create tasks and update work status."),
  Command.withSubcommands([taskCreateCommand, taskStatusCommand]),
);
