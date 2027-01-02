/**
 * The line fork: a fork of a Claude Code session's conversation that writes the agent's
 * one-line progress message in a thread as soon as the user writes there. The session's
 * own answer can take tens of seconds, and a fork, which resends the session's last
 * request with one more message (`$.model.fork`), answers in a few. Only Claude Code
 * sessions have one, made by Leaf's hooks module (`hooks/claude-code.ts`). The Forks
 * tab of `docs/internals.html` draws the design, and `notes/fork-replies.md` holds the
 * measurements.
 *
 * A round is the user's messages and rewrites in one thread that the agent owes an
 * answer. It awaits a line until the agent has said something after the oldest of them
 * (`unlinedTurns`). A message that joins a round before its line goes in gets a line
 * fork of its own, asked about the whole round. One that joins later gets none, since
 * the agent has already spoken in the thread.
 *
 * - The session's pages follower lists a report for each round that awaits a line
 *   (`lineLook`), named by the round's newest message, and the module runs each id
 *   once. One follower lists at a time (the `fork-lane` lease in `hooks.ts`). So each
 *   message gets at most one line fork, asked for when it becomes its round's newest,
 *   even when a module reload starts another follower. A round older than the
 *   follower's first look at the page gets none, and still reaches the session as any
 *   input does.
 * - Leaf posts the line as the agent's progress message (`Thread.postLine`). It checks
 *   under the lock the append takes that the round is still the one the fork was asked
 *   about, so a line is never posted after the session's own words, and never speaks
 *   for a message the fork didn't see. A line that fails the check is dropped.
 * - While the line shows, the waiting messages show as **On it** (`lined` in
 *   `records/activity.ts`), as the maintainer chose. The line starts no work on them,
 *   so the session is still nudged about messages it hasn't picked up.
 * - The session reads the message only once the step it is on has run to its end, so the
 *   line says what the agent will do, never that it is doing it. Leaf tells the fork
 *   what the session is on (`sessionNow`), since the conversation the fork resends
 *   doesn't show it.
 * - The page's diagnostics record each question asked (`fork_asked`) and what came of
 *   it (`fork_outcome`), so a fork that never answers shows. `leaf-dev logs timeline`
 *   shows them beside the session's transcript.
 *
 * Other forks can run at the same moment, each with an answer of its own, so none
 * delays the line. The summary fork is one (`summary-fork.ts`). A new one needs a
 * module, a call in `lineAsk` that says when it is due and gives its prompt, and a
 * `kind` in `Hooks.cmdFork`.
 *
 * The maintainer made these choices:
 *
 * - The fork posts progress and never the answer, because it can call no tools.
 * - The main session decides who does the work of each message. A line fork could
 *   advise it, but the session knows its own work better than a fork reading a
 *   snapshot. Leaf could also spawn a fork to answer (`$.agent.spawn`), which would
 *   answer sooner. Leaf would then have to choose the messages it gives that fork, and
 *   to tell the session what the fork did, since Claude Code reports nothing of an
 *   agent a plugin spawned.
 * - The session gets each message at once rather than after the line. The session
 *   sometimes speaks first, and the line is then dropped. Holding the message back
 *   would need a holder for each thread, a time limit and a wake, only to fix the order
 *   of the two.
 * - The session still posts a progress message of its own, as its reply instructions
 *   ask (`$events.answering.reply` in `kernel-registry.json`), though it replaces the
 *   fork's line seconds later. It is the session's own plan, and sometimes says more
 *   than the fork's line could.
 * - The prompt carries the whole thread, where a delivery to the session cuts a long
 *   one, because the fork can't read the rest and the conversation it inherits may
 *   have lost it to a compaction.
 *
 * `leaf-dev eval run 'line-fork*' --harness claude-code --base` scores a change to the
 * prompt (`dev/ts/commands/_eval/fork.ts`).
 */
import {
  DateTime,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Result,
  Schema,
} from "effect";
import { errorMessage } from "../platform/refusals";
import { FileLock } from "../platform/file-lock";
import { parseRfc3339DateTime } from "../platform/rfc3339";
import type { WorkState } from "../records/activity";
import { type EventRecord, type PageLog, readPageLog } from "../records/events";
import { noteObservation } from "../records/observations";
import { unansweredUpdates, unlinedTurns } from "../records/threads";
import { canonicalPath } from "../storage/files";
import { pageKeyOfCanonical } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, type DeliveryBatch, jsonBlock } from "./delivery";
import {
  type ForkInstruction,
  Words,
  lightFork,
  readAnswer,
  runFacts,
} from "./instructions";
import { Presence } from "./presence";
import { summaryDue, summaryPrompt } from "./summary-fork";
import { Thread } from "./thread";

const LINE_OPENING = "<leaf-line-fork>";

const LineAnswer = Schema.Struct({ line: Words });

export interface LineRoundBasis {
  readonly page: string;
  readonly thread: string;
  readonly inputs: ReadonlyArray<string>;
}

const roundId = (basis: LineRoundBasis): string =>
  `${pageKeyOfCanonical(basis.page)}:${basis.inputs[basis.inputs.length - 1] ?? ""}`;

/** Instruction the pages follower lists for one round awaiting a line. */
const lineListed = (
  pageDir: string,
  thread: string,
  waiting: ReadonlyArray<EventRecord>,
): ForkInstruction => {
  const basis: LineRoundBasis = {
    page: pageDir,
    thread,
    inputs: waiting.map((t) => t.id),
  };
  return {
    id: `line:${roundId(basis)}`,
    do: "report",
    basis: { kind: "line", thread: basis },
  };
};

/** Scan one page for rounds that arrived after `after`. */
export const lineLook = Effect.fn("forks.look")(function* (
  sessionId: string,
  pageDir: string,
  after: number | null,
): Effect.fn.Return<
  readonly [ReadonlyArray<ForkInstruction>, number],
  never,
  FileSystem.FileSystem | Path.Path | FileLock | Claims | Presence
> {
  const claims = yield* Claims;
  const presence = yield* Presence;
  const canonical = yield* canonicalPath(pageDir).pipe(
    Effect.orElseSucceed(() => pageDir),
  );

  return yield* Effect.gen(function* () {
    const log = yield* readPageLog(canonical);
    if (log === undefined) return [[], after ?? 0] as const;
    if (after === null) {
      const lastSeq = log.events[log.events.length - 1]?.seq ?? 0;
      return [[], lastSeq] as const;
    }
    const holder = yield* claims.holder(log.pageDir);
    if (holder === null || holder.claim.id !== sessionId) {
      return [[], after] as const;
    }
    const { work } = yield* presence.readWork(log.pageDir, log.events);
    const reports: Array<ForkInstruction> = [];
    for (const [tid, thread] of work.durable.threads) {
      if (thread.resolved !== null) continue;
      const owed = unansweredUpdates(thread);
      if (owed.length === 0) continue;
      const newestSeq = owed[owed.length - 1]!.seq;
      if (newestSeq <= after) continue;
      const waiting = unlinedTurns(thread, newestSeq);
      if (waiting.length > 0) {
        reports.push(lineListed(canonical, tid, waiting));
      }
    }
    return [reports, after] as const;
  }).pipe(Effect.orElseSucceed(() => [[], after ?? 0] as const));
});

const awaitsLine = (
  log: PageLog,
  basis: LineRoundBasis,
): Effect.Effect<boolean, never, Presence> =>
  Effect.gen(function* () {
    const presence = yield* Presence;
    const reading = yield* presence
      .readWork(log.pageDir, log.events)
      .pipe(Effect.orElseSucceed(() => undefined));
    const thread = reading?.work.durable.threads.get(basis.thread);
    if (thread === undefined) return false;
    const current = unlinedTurns(thread).map((t) => t.id);
    if (current.length !== basis.inputs.length) return false;
    return current.every((id, idx) => id === basis.inputs[idx]);
  });

/** Render a delivery batch as a fenced JSON block for fork prompts. */
export const threadJson = (data: DeliveryBatch): string =>
  jsonBlock({
    page: data.page,
    threads: data.threads,
    events: data.events.map((ev) => {
      const { answer: _a, handling: _h, ...rest } = ev;
      return rest;
    }),
  });

/** Whether the session was partway through a turn when the user wrote at `ts`. A turn that
 *  opened since has the message already. */
const midTurnAt = ({ presence, turn }: WorkState, ts: string): boolean => {
  const opened = parseRfc3339DateTime(presence.turn_opened ?? "");
  const wrote = parseRfc3339DateTime(ts);
  return (
    turn.ended === null &&
    Option.isSome(opened) &&
    Option.isSome(wrote) &&
    DateTime.isLessThan(opened.value, wrote.value)
  );
};

/** What the session is doing as the fork writes, which the conversation it resends may
 *  not show, and so when it reads the message. */
const sessionNow = (
  running: ReadonlyArray<Readonly<Record<string, unknown>>>,
  midTurn: boolean,
): string => {
  if (running.length === 0) {
    return midTurn
      ? "The session is partway through a turn, on a step the conversation above doesn't " +
          "show, such as writing a file. What the user asked for in the turn may not be " +
          "shown either, but the session knows it, so where you can't tell what the message " +
          "refers to, say it in the user's words. It reads the message once that step has " +
          "run to its end, so whatever it does about the message comes after that step."
      : "The session's turn has ended, and it reads the message now.";
  }
  const calls = running
    .map((call) => {
      const tool = String(call["tool"] ?? "");
      const input = Predicate.isObject(call["input"])
        ? (call["input"] as Readonly<Record<string, unknown>>)
        : {};
      const params = Object.entries(input)
        .map(([k, v]) => ` ${k}: ${JSON.stringify(v)}`)
        .join("");
      return `${tool}${params}`;
    })
    .join("; ");
  return (
    "The session is running a tool now, which the conversation above doesn't " +
    `show, and whose result you can't see: ${calls}. It reads the message once that ` +
    "call has run to its end."
  );
};

/** Build the line fork prompt. */
export const linePrompt = (
  threadBlock: string,
  running: ReadonlyArray<Readonly<Record<string, unknown>>>,
  midTurn: boolean,
): string => `${LINE_OPENING}
This message comes from Leaf, not the user. The user just wrote in a thread on a Leaf page this session holds. You are a fork of the session, and Leaf asks you for the one-line progress message it posts in the thread at once, saying what the agent will do about the message.

Every tool call is denied here, so don't call tools, and reply straight away without thinking it over.

${sessionNow(running, midTurn)} The whole thread, as Leaf delivers it; "events" are the user's messages, oldest first:

${threadBlock}

The line stands in the thread as the agent's until the agent's answer replaces it, and has to be true all that time. Write what the agent will do once it has read the message, in the future tense and a few of the user's words ("Will read the reconnect traces"; "Will record your choice and make that change"). Leave the answer out of the line, even where the conversation above holds it.

Reply with this JSON alone: {"line": "<the line>"}
</leaf-line-fork>`;

/** Build the line fork (and any due summary fork) for a round. */
export const lineAsk = Effect.fn("forks.ask")(function* (
  sessionId: string,
  basis: LineRoundBasis,
  running: ReadonlyArray<Readonly<Record<string, unknown>>>,
): Effect.fn.Return<
  ReadonlyArray<ForkInstruction>,
  never,
  FileSystem.FileSystem | Path.Path | FileLock | Claims | Presence | Delivery
> {
  const claims = yield* Claims;
  const presence = yield* Presence;
  const delivery = yield* Delivery;

  const snapshot = yield* Effect.gen(function* () {
    const log = yield* readPageLog(basis.page);
    if (log === undefined) return undefined;
    const holder = yield* claims.holder(log.pageDir);
    if (holder === null || holder.claim.id !== sessionId) return undefined;
    const awaits = yield* awaitsLine(log, basis);
    const reading = yield* presence.readWork(log.pageDir, log.events);
    if (reading.work.replyOwed(basis.thread) === null) return undefined;
    const byId = new Map(log.events.map((e) => [e.id, e]));
    const events = basis.inputs
      .map((id) => byId.get(id))
      .filter((e): e is EventRecord => e !== undefined);
    if (events.length === 0) return undefined;
    const data = yield* delivery.batchData(log.pageDir, log, events, {
      reading,
      whole: true,
    });
    const summary = yield* summaryDue(log, basis);
    const newest = events[events.length - 1]!;
    const midTurn = midTurnAt(reading.work, newest.ts);
    return { awaits, data, summary, midTurn };
  }).pipe(Effect.orElseSucceed(() => undefined));

  if (snapshot === undefined || (!snapshot.awaits && snapshot.summary === null)) {
    return [];
  }

  const whole = threadJson(snapshot.data);
  const named = roundId(basis);
  const beside: Array<ForkInstruction> = [];
  if (snapshot.summary !== null) {
    const prompt = yield* summaryPrompt(whole, snapshot.summary);
    beside.push(lightFork(`summary:${named}`, prompt, { ...snapshot.summary }));
  }
  if (!snapshot.awaits) return beside;

  yield* noteObservation(basis.page, {
    type: "fork_asked",
    session: sessionId,
    thread: basis.thread,
    inputs: basis.inputs,
    running: running.map((call) => String(call["tool"] ?? "")),
  });

  const forked = { kind: "line", thread: basis, running };
  return [
    lightFork(`fork:${named}`, linePrompt(whole, running, snapshot.midTurn), forked),
    ...beside,
  ];
});

/** Route a completed line fork answer to `Thread.postLine` and record outcome. */
const lineRoute = Effect.fn("forks.route")(function* (
  sessionId: string,
  basis: LineRoundBasis,
  options: {
    readonly answer?: string | null | undefined;
    readonly failed?: string | null | undefined;
    readonly running?: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
    readonly run?: Readonly<Record<string, unknown>> | undefined;
  },
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  never,
  FileSystem.FileSystem | Path.Path | FileLock | Presence | Thread
> {
  const presence = yield* Presence;
  const threadService = yield* Thread;

  let failed = options.failed ?? null;
  let parsedLine: string | undefined;
  if (options.answer !== null && options.answer !== undefined) {
    const parsed = yield* Effect.result(readAnswer(options.answer, LineAnswer));
    if (Result.isSuccess(parsed)) parsedLine = parsed.success.line.trim();
    else failed = parsed.failure.reason;
  }

  let outcome: Readonly<Record<string, unknown>>;
  if (parsedLine === undefined) {
    outcome = {
      outcome: "failed",
      why: `the fork failed: ${failed ?? "no answer"}`,
    };
  } else {
    const text = parsedLine;
    outcome = yield* threadService
      .postLine(basis.page, basis.thread, text, {
        session: sessionId,
        fence: (txn) =>
          awaitsLine(txn, basis).pipe(Effect.provideService(Presence, presence)),
      })
      .pipe(
        Effect.map((record) =>
          record === null
            ? {
                outcome: "dropped",
                why: "the agent spoke in the thread, or a turn joined its round, first",
                text,
              }
            : { outcome: "posted", text, line: record.id },
        ),
        Effect.catchTags({
          DeliveryRefusedError: (err) =>
            Effect.succeed({ outcome: "dropped", why: err.reason, text }),
          RefusedError: (err) =>
            Effect.succeed({
              outcome: "refused",
              why: `the message was refused: ${err.reason}`,
              text,
            }),
        }),
        Effect.catch((err) =>
          Effect.succeed({ outcome: "dropped", why: errorMessage(err), text }),
        ),
      );
  }

  yield* noteObservation(basis.page, {
    type: "fork_outcome",
    session: sessionId,
    thread: basis.thread,
    inputs: basis.inputs,
    ...outcome,
    running: options.running ?? [],
    ...(options.run ?? {}),
  });
  return outcome;
});

/** Step dispatcher for line-fork reports. */
export const lineStep = Effect.fn("forks.step")(function* (
  sessionId: string,
  payload: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  Readonly<Record<string, unknown>> | null,
  never,
  FileSystem.FileSystem | Path.Path | FileLock | Claims | Presence | Delivery | Thread
> {
  const rawBasis = Predicate.isObject(payload["basis"])
    ? (payload["basis"] as Readonly<Record<string, unknown>>)
    : {};
  const rawThread = Predicate.isObject(rawBasis["thread"])
    ? (rawBasis["thread"] as Readonly<Record<string, unknown>>)
    : {};
  const basis: LineRoundBasis = {
    page: String(rawThread["page"] ?? ""),
    thread: String(rawThread["thread"] ?? ""),
    inputs: Array.isArray(rawThread["inputs"])
      ? rawThread["inputs"].filter((i): i is string => typeof i === "string")
      : [],
  };
  const runningFromPayload = Array.isArray(payload["running"])
    ? payload["running"].filter((r): r is Readonly<Record<string, unknown>> =>
        Predicate.isObject(r),
      )
    : [];

  if (payload["do"] === "report" && !("failed" in payload)) {
    const forks = yield* lineAsk(sessionId, basis, runningFromPayload);
    return forks.length > 0 ? { do: forks } : null;
  }

  const runningFromBasis = Array.isArray(rawBasis["running"])
    ? rawBasis["running"].filter((r): r is Readonly<Record<string, unknown>> =>
        Predicate.isObject(r),
      )
    : runningFromPayload;

  const outcome = yield* lineRoute(sessionId, basis, {
    answer: typeof payload["answer"] === "string" ? payload["answer"] : null,
    failed: typeof payload["failed"] === "string" ? payload["failed"] : null,
    running: runningFromBasis,
    run: runFacts(payload),
  });
  return {
    ...outcome,
    log: `the line fork for thread ${basis.thread}: ${String(outcome["outcome"])}`,
  };
});
