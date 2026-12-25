/** `leaf thread {create, reply, edit, summarize, resolve, reopen}` CLI commands. */
import { Effect, Option, type PlatformError, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import type { DeliveryRefusedError } from "../agents/delivery";
import { LiveAgentsLayer } from "../agents/live-layer";
import { ANSWER_REF_RE, parseAnswerRef, taskFields } from "../agents/page-ops";
import { type OwedAnswerError, Thread } from "../agents/thread";
import { resultCommand } from "../platform/command-result";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { EventRecord } from "../records/events";
import type { EventRefusedError } from "../records/findings";
import { type DuplicateEventIdError, refusingWrites } from "../records/transaction";
import { collapse, drawnMarkup } from "../source/passages";
import { resolvePageDir } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { readBodyInput } from "./body-input";

type ThreadResultError =
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | DeliveryRefusedError
  | OwedAnswerError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

const mapThreadErrors = <A, R>(
  eff: Effect.Effect<A, ThreadResultError, R>,
): Effect.Effect<
  A,
  | RefusedError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError,
  R
> =>
  refusingWrites(eff).pipe(
    Effect.catchTags({
      DeliveryRefusedError: (err) =>
        Effect.fail(new RefusedError({ reason: err.reason })),
      OwedAnswerError: (err) => Effect.fail(new RefusedError({ reason: err.reason })),
    }),
  );

const checkDraws = Effect.fnUntraced(function* (
  pageDir: string,
  kind: string,
  body: string | undefined,
) {
  if (body === undefined || drawnMarkup(body) === "") return;
  const { checkMessageDraws } = yield* Effect.promise(() => import("../pages/drawing"));
  yield* checkMessageDraws(pageDir, kind, body);
});

const threadCreateCommand = resultCommand(
  "create",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    quote: Flag.optional(
      Flag.String("quote").pipe(
        Flag.withDescription("the exact words on the page to anchor the thread to"),
      ),
    ),
    element: Flag.optional(
      Flag.String("element").pipe(
        Flag.withMetavar("ID"),
        Flag.withDescription("the element to anchor to, or to find --quote in"),
      ),
    ),
    part: Flag.optional(
      Flag.String("part").pipe(
        Flag.withMetavar("ID"),
        Flag.withDescription("a part of the picture --element draws"),
      ),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(Flag.withDescription("the comment's text")),
    ),
    file: Flag.optional(
      Flag.String("file").pipe(
        Flag.withMetavar("PATH"),
        Flag.withDescription("read the comment's text from PATH, - for stdin"),
      ),
    ),
    title: Flag.String("title").pipe(
      Flag.withDescription("the thread's subject, in a few words"),
    ),
    question: Flag.Boolean("question").pipe(
      Flag.withDefault(false),
      Flag.withDescription("keep the message in Questions until the user answers it"),
    ),
    parentTask: Flag.optional(
      Flag.String("parent").pipe(
        Flag.withMetavar("ID"),
        Flag.withDescription(
          "with --question: the task of yours that needs the answer",
        ),
      ),
    ),
  },
  EventRecord,
  ({ element, file, page, parentTask, part, question, quote, text, title }) =>
    Effect.gen(function* () {
      if (Option.isSome(parentTask) && !question) {
        return yield* new RefusedError({
          reason: "--parent requires --question",
          exitCode: 2,
        });
      }
      const pageDir = yield* resolvePageDir(page);
      const body = (yield* readBodyInput(text, file)) ?? "";
      yield* checkDraws(pageDir, "comment", body);
      const thread = yield* Thread;
      return yield* mapThreadErrors(
        thread.cmdComment(pageDir, body, {
          quote: Option.getOrUndefined(quote),
          element: Option.getOrUndefined(element),
          part: Option.getOrUndefined(part),
          title,
          question,
          parentTask: Option.getOrUndefined(parentTask),
        }),
      );
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Open a thread on the words --quote gives or on --element, or on the page as a whole.",
  ),
  Command.withShortDescription("Open a thread on words, an element or the whole page."),
);

const REPLY_CONFLICTS: ReadonlyArray<ReadonlyArray<ReadonlyArray<string>>> = [
  [["--done", "--no-reply"], ["--task"], ["--question"], ["--ephemeral"]],
  [["--resolve"], ["--task", "--question", "--ephemeral"]],
  [["--text", "--file"], ["--emoji"], ["--no-reply"]],
  [["--running"], ["--later"], ["--on-hold"]],
  [["--quote", "--element", "--part"], ["--detach"], ["--no-reply"], ["--ephemeral"]],
];

const WHO_ACTS =
  ". Give the one that says who acts next: --question for the user, --task for you," +
  " --done for nobody; --ephemeral answers nothing. An asking widget in the text," +
  " such as <lf-options>, asks by itself";

const checkReplyOptionConflicts = (
  given: ReadonlySet<string>,
): Effect.Effect<void, RefusedError> => {
  for (const slots of REPLY_CONFLICTS) {
    const met: Array<string> = [];
    for (const slot of slots) {
      const hit = slot.find((flag) => given.has(flag));
      if (hit !== undefined) met.push(hit);
    }
    if (met.length > 1) {
      return Effect.fail(
        new RefusedError({
          reason:
            `${met.join(" and ")} cannot be used together` +
            (slots[0]!.includes("--done") ? WHO_ACTS : ""),
          exitCode: 2,
        }),
      );
    }
  }
  const taskOnly = ["--running", "--later", "--on-hold", "--gates"].filter((f) =>
    given.has(f),
  );
  if (taskOnly.length > 0 && !given.has("--task")) {
    return Effect.fail(
      new RefusedError({
        reason: `${taskOnly.join(", ")} requires --task`,
        exitCode: 2,
      }),
    );
  }
  return Effect.void;
};

const threadReplyCommand = resultCommand(
  "reply",
  {
    destination: Argument.String("reference_or_page").pipe(
      Argument.withDescription("An `answer.ref`, or PAGE when also passing MESSAGE."),
    ),
    message: Argument.optional(
      Argument.String("message").pipe(
        Argument.withDescription(
          "Message id in PAGE's thread (when replying by PAGE MESSAGE).",
        ),
      ),
    ),
    done: Flag.Boolean("done").pipe(
      Flag.withDefault(false),
      Flag.withDescription("answer: the reply delivers all that was asked"),
    ),
    noReply: Flag.Boolean("no-reply").pipe(
      Flag.withDefault(false),
      Flag.withDescription("answer: settle the update with no message"),
    ),
    resolve: Flag.Boolean("resolve").pipe(
      Flag.withDefault(false),
      Flag.withDescription("then resolve the thread"),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(Flag.withDescription("the reply's text")),
    ),
    file: Flag.optional(
      Flag.String("file").pipe(
        Flag.withMetavar("PATH"),
        Flag.withDescription("read the reply's text from PATH, - for stdin"),
      ),
    ),
    emoji: Flag.optional(
      Flag.String("emoji").pipe(
        Flag.withMetavar("EMOJI"),
        Flag.withDescription("reply with one emoji, a reaction, in place of text"),
      ),
    ),
    task: Flag.optional(
      Flag.String("task").pipe(
        Flag.withMetavar("TITLE"),
        Flag.withDescription("answer: open a task of yours under the reply's id"),
      ),
    ),
    running: Flag.optional(
      Flag.String("running").pipe(
        Flag.withMetavar("LINE"),
        Flag.withDescription("with --task: start it now with LINE"),
      ),
    ),
    later: Flag.Boolean("later").pipe(
      Flag.withDefault(false),
      Flag.withDescription("with --task: put it off, with no reminders"),
    ),
    onHold: Flag.optional(
      Flag.String("on-hold").pipe(
        Flag.withMetavar("WHAT"),
        Flag.withDescription("with --task: park on_hold waiting on WHAT"),
      ),
    ),
    gates: Flag.String("gates").pipe(
      Flag.withMetavar("widget:ID"),
      Flag.atLeast(0),
      Flag.withDescription("with --task: gate widget questions until the task ends"),
    ),
    ephemeral: Flag.Boolean("ephemeral").pipe(
      Flag.withDefault(false),
      Flag.withDescription("post a one-line progress message, answering nothing"),
    ),
    question: Flag.String("question").pipe(
      Flag.withMetavar("[ID]"),
      Flag.withOptionalValue(""),
      Flag.atLeast(0),
      Flag.withDescription(
        "answer: the reply asks the user something, and stays in Questions until they answer it; with the ID of a question their reply left standing, ask that again (repeat for more)",
      ),
    ),
    parentTask: Flag.optional(
      Flag.String("parent").pipe(
        Flag.withMetavar("ID"),
        Flag.withDescription("with --task or --question: parent own task id"),
      ),
    ),
    quote: Flag.optional(
      Flag.String("quote").pipe(
        Flag.withDescription("move the thread onto exact words"),
      ),
    ),
    element: Flag.optional(Flag.String("element").pipe(Flag.withMetavar("ID"))),
    part: Flag.optional(Flag.String("part").pipe(Flag.withMetavar("ID"))),
    detach: Flag.Boolean("detach").pipe(
      Flag.withDefault(false),
      Flag.withDescription("detach the thread anchor, leaving it in Threads"),
    ),
  },
  EventRecord,
  (args) =>
    Effect.gen(function* () {
      const given = new Set<string>();
      if (args.done) given.add("--done");
      if (args.noReply) given.add("--no-reply");
      if (args.resolve) given.add("--resolve");
      if (Option.isSome(args.text)) given.add("--text");
      if (Option.isSome(args.file)) given.add("--file");
      if (Option.isSome(args.emoji)) given.add("--emoji");
      if (Option.isSome(args.task)) given.add("--task");
      if (Option.isSome(args.running)) given.add("--running");
      if (args.later) given.add("--later");
      if (Option.isSome(args.onHold)) given.add("--on-hold");
      if (args.gates.length > 0) given.add("--gates");
      if (args.ephemeral) given.add("--ephemeral");
      if (args.question.length > 0) given.add("--question");
      if (Option.isSome(args.quote)) given.add("--quote");
      if (Option.isSome(args.element)) given.add("--element");
      if (Option.isSome(args.part)) given.add("--part");
      if (args.detach) given.add("--detach");

      yield* checkReplyOptionConflicts(given);

      let questionOpt: boolean | ReadonlyArray<string> = false;
      if (args.question.includes("")) {
        if (args.question.length > 1) {
          return yield* new RefusedError({
            reason:
              "--question takes the ids of questions to ask again, or no id for one new question, not both",
            exitCode: 2,
          });
        }
        questionOpt = true;
      } else if (args.question.length > 0) {
        questionOpt = args.question;
      }
      if (
        Option.isSome(args.parentTask) &&
        Option.isNone(args.task) &&
        questionOpt !== true
      ) {
        return yield* new RefusedError({
          reason:
            "--parent requires --task, or --question without an ID, since a question asked again keeps the task it was asked for",
          exitCode: 2,
        });
      }

      const taskObj = Option.isSome(args.task)
        ? {
            title: collapse(args.task.value),
            ...taskFields(
              args.later ? "later" : Option.isSome(args.onHold) ? "on_hold" : undefined,
              Option.getOrUndefined(args.onHold),
              args.gates,
            ),
          }
        : undefined;

      const silent = args.noReply || Option.isSome(args.emoji);
      const said = silent ? undefined : yield* readBodyInput(args.text, args.file);
      const replyOpts = {
        text: said,
        emoji: Option.getOrUndefined(args.emoji),
        noReply: args.noReply,
        done: args.done,
        ephemeral: args.ephemeral,
        question: questionOpt,
        task: taskObj,
        running: Option.getOrUndefined(args.running),
        parentTask: Option.getOrUndefined(args.parentTask),
        resolve: args.resolve,
        quote: Option.getOrUndefined(args.quote),
        element: Option.getOrUndefined(args.element),
        part: Option.getOrUndefined(args.part),
        detach: args.detach,
      };

      const thread = yield* Thread;
      if (Option.isSome(args.message)) {
        const { value: message } = args.message;
        for (const [reference, extra] of [
          [args.destination, message],
          [message, args.destination],
        ] as const) {
          if (ANSWER_REF_RE.test(reference)) {
            return yield* new RefusedError({
              reason: `${reference} is the whole address of an answer, so leave out ${JSON.stringify(extra)}`,
              exitCode: 2,
            });
          }
        }
        const pageDir = yield* resolvePageDir(args.destination);
        yield* checkDraws(pageDir, "reply", said);
        return yield* mapThreadErrors(
          thread.postReply(pageDir, { parent: message }, replyOpts),
        );
      }

      const declaresNext =
        args.done ||
        args.noReply ||
        Option.isSome(args.task) ||
        questionOpt !== false ||
        args.ephemeral;
      if (!declaresNext) {
        return yield* new RefusedError({
          reason:
            "declare what the answer leaves with --done, --no-reply, --task TITLE, or --question",
          exitCode: 2,
        });
      }
      const answered = parseAnswerRef(args.destination);
      if (answered !== undefined) yield* checkDraws(answered.pageDir, "reply", said);
      return yield* mapThreadErrors(thread.postAnswer(args.destination, replyOpts));
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Answer an update by `answer.ref`, or add a message to a thread.",
  ),
  Command.withShortDescription("Answer an update, or add a message to a thread."),
);

const threadEditCommand = resultCommand(
  "edit",
  {
    page: Argument.String("page"),
    message: Argument.String("message"),
    text: Flag.optional(
      Flag.String("text").pipe(Flag.withDescription("the replacement text")),
    ),
    file: Flag.optional(
      Flag.String("file").pipe(
        Flag.withMetavar("PATH"),
        Flag.withDescription("read replacement text from PATH, - for stdin"),
      ),
    ),
    title: Flag.optional(
      Flag.String("title").pipe(
        Flag.withDescription("the thread's new title, in a few words"),
      ),
    ),
  },
  Schema.Struct({ records: Schema.Array(EventRecord) }),
  ({ file, message, page, text, title }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const renamesOnly =
        Option.isSome(title) && Option.isNone(text) && Option.isNone(file);
      const body = renamesOnly ? undefined : yield* readBodyInput(text, file);
      yield* checkDraws(pageDir, "edit", body);
      const thread = yield* Thread;
      const records = yield* mapThreadErrors(
        thread.cmdEdit(pageDir, message, body, {
          title: Option.getOrUndefined(title),
        }),
      );
      return { records };
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Replace the text of MESSAGE, rename its thread with --title, or both.",
  ),
  Command.withShortDescription("Edit a message's text, or its thread's title."),
);

const threadSummarizeCommand = resultCommand(
  "summarize",
  {
    page: Argument.String("page"),
    fromMessage: Flag.String("from").pipe(
      Flag.withMetavar("MESSAGE"),
      Flag.withDescription("the first message to fold"),
    ),
    throughMessage: Flag.String("through").pipe(
      Flag.withMetavar("MESSAGE"),
      Flag.withDescription("the last message to fold"),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(Flag.withDescription("the summary's Markdown")),
    ),
    file: Flag.optional(
      Flag.String("file").pipe(
        Flag.withMetavar("PATH"),
        Flag.withDescription("read the summary's Markdown from PATH, - for stdin"),
      ),
    ),
    label: Flag.optional(
      Flag.String("label").pipe(
        Flag.withDescription(
          "a name for the folded messages, shown before the summary",
        ),
      ),
    ),
  },
  EventRecord,
  ({ file, fromMessage, label, page, text, throughMessage }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const body = yield* readBodyInput(text, file);
      const thread = yield* Thread;
      const record = yield* mapThreadErrors(
        thread.cmdSummarize(pageDir, fromMessage, throughMessage, body, {
          label: Option.getOrUndefined(label),
        }),
      );
      if (record === null) {
        return yield* new RefusedError({ reason: "summary was not appended" });
      }
      return record;
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription("Fold a run of messages in one thread under a summary."),
  Command.withShortDescription(
    "Fold a run of messages under a summary, to shorten a thread.",
  ),
);

const threadResolveCommand = resultCommand(
  "resolve",
  {
    page: Argument.String("page"),
    message: Argument.String("message"),
  },
  EventRecord,
  ({ message, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const thread = yield* Thread;
      return yield* mapThreadErrors(thread.cmdResolve(pageDir, message));
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription("Resolve the thread MESSAGE is in."),
  Command.withShortDescription("Resolve a thread as the agent."),
);

const threadReopenCommand = resultCommand(
  "reopen",
  {
    page: Argument.String("page"),
    message: Argument.String("message"),
  },
  EventRecord,
  ({ message, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const thread = yield* Thread;
      return yield* mapThreadErrors(thread.cmdReopen(pageDir, message));
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription("Reopen the resolved thread MESSAGE is in."),
  Command.withShortDescription("Reopen a resolved thread as the agent."),
);

export const threadCommand = Command.make("thread").pipe(
  Command.withDescription("Create and answer threads as the agent, and maintain them."),
  Command.withShortDescription("Create, answer, edit, summarize, or resolve a thread."),
  Command.withSubcommands([
    threadCreateCommand,
    threadReplyCommand,
    threadEditCommand,
    threadSummarizeCommand,
    threadResolveCommand,
    threadReopenCommand,
  ]),
);
