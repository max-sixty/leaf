/** `leaf thread {create, reply, edit, summarize, resolve, reopen}` CLI commands. */
import { Effect, Option, type PlatformError, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import type { DeliveryRefusedError } from "../agents/delivery";
import { LiveAgentsLayer } from "../agents/live-layer";
import { ANSWER_REF_RE, parseAnswerRef, taskFields } from "../agents/page-ops";
import { NEXT_UNDECLARED, type OwedAnswerError, Thread } from "../agents/thread";
import { writablePageDir } from "../pages/renewal";
import { resultCommand } from "../platform/command-result";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { NO_BODY } from "../platform/util";
import { EventRecord, readEvents, withdrawnIds } from "../records/events";
import { collapse, drawnMarkup } from "../source/passages";
import { kindsDeclaring } from "../source/registry";
import { readBodyInput } from "./body-input";

type ThreadResultError =
  | RefusedError
  | DeliveryRefusedError
  | OwedAnswerError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

const mapThreadErrors = <A, R>(
  eff: Effect.Effect<A, ThreadResultError, R>,
): Effect.Effect<
  A,
  RefusedError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  R
> =>
  eff.pipe(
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
        Flag.withDescription(
          "a part or data item --element draws, from its `parts` in `leaf page state PAGE ID`",
        ),
      ),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription("the comment's text; without it, from stdin"),
      ),
    ),
    title: Flag.String("title").pipe(
      Flag.withDescription("the thread's subject, in a few words (required)"),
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
  ({ element, page, parentTask, part, question, quote, text, title }) =>
    Effect.gen(function* () {
      if (Option.isSome(parentTask) && !question) {
        return yield* new RefusedError({
          reason: "--parent requires --question",
          exitCode: 2,
        });
      }
      const pageDir = yield* writablePageDir(page);
      const body = (yield* readBodyInput(text)) ?? "";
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
    "Open a thread on the words --quote gives or on --element, or, with neither, on the page as a whole. The printed record's `id` is the thread's.\n\n" +
      "The text is Markdown. HTML in it draws, and is checked before the thread opens. A --question is answered by a widget in the text that asks (such as an `lf-options` choice), or else by the user's next message in the thread. The saved source goes live first, so --quote its words. A quote that stands more than once is refused. One that Leaf doesn't find in the page's files is noted; unless the page as drawn shows it once, the thread stands on its element or, with none, in Threads.",
  ),
  Command.withShortDescription("Open a thread on words, an element or the whole page."),
);

const REPLY_CONFLICTS: ReadonlyArray<ReadonlyArray<ReadonlyArray<string>>> = [
  [["--done", "--no-reply"], ["--task"], ["--question"], ["--progress"]],
  [["--resolve"], ["--task", "--question", "--progress"]],
  [["--text"], ["--emoji"], ["--no-reply"]],
  [["--running"], ["--later"], ["--on-hold"]],
  [["--quote", "--element", "--part"], ["--detach"], ["--no-reply"], ["--progress"]],
];

const WHO_ACTS =
  ". Give the one that says who acts next: --question for the user, --task for you," +
  " --done for nobody; --progress answers nothing. An asking widget in the text," +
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
  const taskOnly = ["--running", "--later", "--on-hold", "--blocks"].filter((f) =>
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
      Argument.withDescription(
        "The `answer.ref` of the update to answer, or a page directory with MESSAGE.",
      ),
    ),
    message: Argument.optional(
      Argument.String("message").pipe(
        Argument.withDescription(
          "With a page: the id of a message in the thread to add to.",
        ),
      ),
    ),
    done: Flag.Boolean("done").pipe(
      Flag.withDefault(false),
      Flag.withDescription("answer: the reply delivers all that was asked"),
    ),
    noReply: Flag.Boolean("no-reply").pipe(
      Flag.withDefault(false),
      Flag.withDescription("answer: settle the update with no message, as for thanks"),
    ),
    resolve: Flag.Boolean("resolve").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "then resolve the thread; with --done, --no-reply, or PAGE MESSAGE",
      ),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription("the reply's text; without it, from stdin"),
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
        Flag.withDescription(
          "answer: it tells them something now, and you owe more work; opens a task of yours under the reply's id, not yet started, which `leaf task status` updates",
        ),
      ),
    ),
    running: Flag.String("running").pipe(
      Flag.withOptionalValue(""),
      Flag.optional,
      Flag.withMetavar("LINE"),
      Flag.withDescription(
        "with --task: you are on it now; optional LINE says what you are doing (write after arguments, or attach with =, or it takes the next one as LINE)",
      ),
    ),
    later: Flag.Boolean("later").pipe(
      Flag.withDefault(false),
      Flag.withDescription("with --task: put it off, with no reminders"),
    ),
    onHold: Flag.String("on-hold").pipe(
      Flag.withOptionalValue(""),
      Flag.optional,
      Flag.withMetavar("WHAT"),
      Flag.withDescription(
        "with --task: it waits on something you don't control, with no reminders; optional WHAT names it, as the page shows it after “Waiting on” (write after arguments, or attach with =, or it takes the next one as WHAT)",
      ),
    ),
    blocks: Flag.String("blocks").pipe(
      Flag.withMetavar("ID"),
      Flag.atLeast(0),
      Flag.withDescription(
        "with --task: keep question ID out of Questions until the task ends; repeat for more",
      ),
    ),
    progress: Flag.Boolean("progress").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "post a one-line progress message, which answers nothing and lights no dot",
      ),
    ),
    question: Flag.String("question").pipe(
      Flag.withMetavar("[ID]"),
      Flag.withOptionalValue(""),
      Flag.atLeast(0),
      Flag.withDescription(
        "answer: the reply asks the user something, and stays in Questions until they answer it; with the ID of a question their reply left standing, ask that again, repeated for more. Write it after the arguments, or it takes the next one as ID",
      ),
    ),
    parentTask: Flag.optional(
      Flag.String("parent").pipe(
        Flag.withMetavar("ID"),
        Flag.withDescription(
          "with --task, or --question without an ID: the task of yours it is a step of",
        ),
      ),
    ),
    quote: Flag.optional(
      Flag.String("quote").pipe(
        Flag.withDescription("move the thread onto these exact words on the page"),
      ),
    ),
    element: Flag.optional(
      Flag.String("element").pipe(
        Flag.withMetavar("ID"),
        Flag.withDescription("move it onto this element, or find --quote in it"),
      ),
    ),
    part: Flag.optional(
      Flag.String("part").pipe(
        Flag.withMetavar("ID"),
        Flag.withDescription("move it onto this part or data item --element draws"),
      ),
    ),
    detach: Flag.Boolean("detach").pipe(
      Flag.withDefault(false),
      Flag.withDescription("take the thread off the page, leaving it in Threads"),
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
      if (Option.isSome(args.emoji)) given.add("--emoji");
      if (Option.isSome(args.task)) given.add("--task");
      if (Option.isSome(args.running)) given.add("--running");
      if (args.later) given.add("--later");
      if (Option.isSome(args.onHold)) given.add("--on-hold");
      if (args.blocks.length > 0) given.add("--blocks");
      if (args.progress) given.add("--progress");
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

      const taskState = Option.isSome(args.running)
        ? "running"
        : args.later
          ? "later"
          : Option.isSome(args.onHold)
            ? "on_hold"
            : undefined;
      const taskText =
        (Option.isSome(args.running)
          ? args.running.value
          : Option.getOrUndefined(args.onHold)) || undefined;
      const taskObj = Option.isSome(args.task)
        ? {
            title: collapse(args.task.value),
            ...taskFields(taskState, taskText, args.blocks),
          }
        : undefined;

      const silent = args.noReply || Option.isSome(args.emoji);
      const said = silent ? undefined : yield* readBodyInput(args.text);
      const replyOpts = {
        text: said,
        emoji: Option.getOrUndefined(args.emoji),
        noReply: args.noReply,
        done: args.done,
        progress: args.progress,
        question: questionOpt,
        task: taskObj,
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
        const pageDir = yield* writablePageDir(args.destination);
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
        args.progress;
      if (!declaresNext) {
        return yield* new RefusedError({ reason: NEXT_UNDECLARED, exitCode: 2 });
      }
      const answered = parseAnswerRef(args.destination);
      if (answered !== undefined) yield* checkDraws(answered.pageDir, "reply", said);
      return yield* mapThreadErrors(thread.postAnswer(args.destination, replyOpts));
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Answer an update, or add a message to a thread.\n\n" +
      "leaf thread reply REF ...           answers the update whose `answer.ref` is REF, in its delivery and, once you have received that, in `activity.answers` in `leaf page state`\n" +
      "leaf thread reply PAGE MESSAGE ...  answers MESSAGE where it is the update the thread owes an answer, and otherwise adds to its thread and answers nothing\n\n" +
      "An answer needs exactly one of --done, --no-reply, --task and --question, which say who acts next. A message that answers nothing needs none of them, takes --done only where the thread owes no answer, and refuses --no-reply.\n\n" +
      "The text is Markdown. HTML in it draws, and is checked before the reply posts. Any reply but --progress activates the saved source, and is refused while that is invalid.\n\n" +
      "A reply reopens a resolved thread unless --resolve closes it again; --no-reply and --progress leave it closed. Only the reply's own record is printed.",
  ),
  Command.withShortDescription("Answer an update, or add a message to a thread."),
);

/** The message's whole text with `words` in place of the one `quote` in it, and the
 *  record that text was read from, as an edit's `base`. */
const reworded = Effect.fnUntraced(function* (
  pageDir: string,
  message: string,
  quote: string,
  words: string,
) {
  const events = yield* readEvents(pageDir);
  const withdrawn = withdrawnIds(events);
  const messages = kindsDeclaring("message");
  const latest = events.findLast((event) =>
    event.kind === "edit"
      ? event.message === message && !withdrawn.has(event.id)
      : event.id === message && messages.has(event.kind),
  );
  const text = latest?.["text"];
  // Admission says why any other message can't be edited.
  if (latest?.author !== "agent" || typeof text !== "string") return { text: words };
  const at = quote === "" ? -1 : text.indexOf(quote);
  if (at === -1) {
    return yield* new RefusedError({
      reason: `--quote isn't in the message, whose text as written is ${JSON.stringify(text)}`,
    });
  }
  if (text.indexOf(quote, at + 1) !== -1) {
    return yield* new RefusedError({
      reason:
        "--quote stands more than once in the message; quote more of the words around the one to replace",
    });
  }
  return {
    text: text.slice(0, at) + words + text.slice(at + quote.length),
    base: latest.id,
  };
});

const threadEditCommand = resultCommand(
  "edit",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    message: Argument.String("message").pipe(
      Argument.withDescription("The id of the message to edit."),
    ),
    quote: Flag.optional(
      Flag.String("quote").pipe(
        Flag.withDescription(
          "replace only these words, exactly as the message's source has them",
        ),
      ),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription("the replacement text; without it, from stdin"),
      ),
    ),
    title: Flag.optional(
      Flag.String("title").pipe(
        Flag.withDescription("the thread's new title, in a few words"),
      ),
    ),
  },
  Schema.Struct({ records: Schema.Array(EventRecord) }),
  ({ message, page, quote, text, title }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      const renamesOnly =
        Option.isSome(title) && Option.isNone(text) && Option.isNone(quote);
      let body = renamesOnly ? undefined : yield* readBodyInput(text);
      let base: string | undefined;
      if (Option.isSome(quote)) {
        // A heredoc ends its words with a line end that the sentence around them lacks.
        if (Option.isNone(text) && !quote.value.endsWith("\n")) {
          body = body?.replace(/\r?\n$/, "");
        }
        if (Option.isNone(text) && !body) {
          return yield* new RefusedError({
            reason: `empty text (${NO_BODY}; pass --text '' to cut the quoted words)`,
            exitCode: 2,
          });
        }
        ({ text: body, base } = yield* reworded(
          pageDir,
          message,
          quote.value,
          body ?? "",
        ));
      }
      yield* checkDraws(pageDir, "edit", body);
      const thread = yield* Thread;
      const records = yield* mapThreadErrors(
        thread.cmdEdit(pageDir, message, body, {
          title: Option.getOrUndefined(title),
          base,
        }),
      );
      return { records };
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Replace the text of MESSAGE, which you wrote, or the words --quote gives in it, rename its thread with --title, or do both, with --text. Without --text, --title leaves the text as it is, and takes a message by anyone.",
  ),
  Command.withShortDescription("Edit a message's text, or its thread's title."),
);

const threadSummarizeCommand = resultCommand(
  "summarize",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    fromMessage: Flag.String("from").pipe(
      Flag.withMetavar("MESSAGE"),
      Flag.withDescription("the first message to fold (required)"),
    ),
    throughMessage: Flag.String("through").pipe(
      Flag.withMetavar("MESSAGE"),
      Flag.withDescription("the last message to fold (required)"),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription("the summary's Markdown; without it, from stdin"),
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
  ({ fromMessage, label, page, text, throughMessage }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      const body = yield* readBodyInput(text);
      const thread = yield* Thread;
      // Only a caller's fence leaves a summary unwritten.
      return (yield* mapThreadErrors(
        thread.cmdSummarize(pageDir, fromMessage, throughMessage, body, {
          label: Option.getOrUndefined(label),
        }),
      ))!;
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Fold a run of messages in one thread under a summary. The user can unfold them. An empty summary, `--text ''`, folds them without words. A later summary that overlaps this one replaces it.",
  ),
  Command.withShortDescription(
    "Fold a run of messages under a summary, to shorten a thread.",
  ),
);

const threadResolveCommand = resultCommand(
  "resolve",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    message: Argument.String("message").pipe(
      Argument.withDescription("The id of any message in the thread."),
    ),
  },
  EventRecord,
  ({ message, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      const thread = yield* Thread;
      return yield* mapThreadErrors(thread.cmdResolve(pageDir, message));
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Resolve the thread MESSAGE is in.\n\n" +
      'This takes the questions asked in it out of Questions, as where the user answered one elsewhere, and drops any answer you owe there, until the thread is reopened. The user ordinarily closes a thread; the Leaf skill\'s references/threads.md, "Keeping a thread current", says when you may. To add a last word in the same step, use `leaf thread reply --resolve` instead.',
  ),
  Command.withShortDescription("Resolve a thread as the agent."),
);

const threadReopenCommand = resultCommand(
  "reopen",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    message: Argument.String("message").pipe(
      Argument.withDescription("The id of any message in the thread."),
    ),
  },
  EventRecord,
  ({ message, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      const thread = yield* Thread;
      return yield* mapThreadErrors(thread.cmdReopen(pageDir, message));
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Reopen the thread MESSAGE is in without posting a message. It brings back the questions your resolving ended, but not those the user's resolving ended.",
  ),
  Command.withShortDescription("Reopen a resolved thread as the agent."),
);

export const threadCommand = Command.make("thread").pipe(
  Command.withDescription(
    "Create and answer threads as the agent, and maintain them. MESSAGE is the id of any message in the thread; `leaf page state` lists each thread by its first message's.",
  ),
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
