/**
 * The line fork: generates an immediate one-line progress message in a thread
 * as soon as the user posts there, alongside any due summary fork
 * (`src/leaf/agents/forks.py`).
 */
import { Effect, FileSystem, Path, Predicate } from "effect";
import type { EventRecord } from "../records/events";
import { canonicalPath } from "../storage/files";
import { pageKeyOfCanonical } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, type DeliveryBatch, jsonBlock } from "./delivery";
import {
  type ForkInstruction,
  lightFork,
  readAnswer,
  runFacts,
  WORDS_SCHEMA,
} from "./instructions";
import {
  EventWriterPort,
  type PageTransactionContext,
  requiresAgentAttention,
  type ThreadDigest,
} from "./ports";
import { Presence } from "./presence";
import { summaryDue, summaryPrompt } from "./summary-fork";
import { isAnswerEvent, Thread } from "./thread";

const LINE_OPENING = "<leaf-line-fork>";

const LINE_ANSWER_SCHEMA = {
  type: "object",
  properties: { line: WORDS_SCHEMA },
  required: ["line"],
  additionalProperties: false,
} as const;

export interface LineRoundBasis {
  readonly page: string;
  readonly thread: string;
  readonly inputs: ReadonlyArray<string>;
}

const roundId = (basis: LineRoundBasis): string =>
  `${pageKeyOfCanonical(basis.page)}:${basis.inputs[basis.inputs.length - 1] ?? ""}`;

/** User turns in `thread` still owed an answer. */
const unansweredUpdates = (
  thread: ThreadDigest,
): ReadonlyArray<EventRecord> => {
  const answered = new Set<string>();
  for (const turn of thread.turns) {
    if (isAnswerEvent(turn) && typeof turn["responds"] === "string") {
      answered.add(turn["responds"]);
    }
  }
  return thread.turns.filter(
    (t) =>
      t.author === "user" &&
      requiresAgentAttention(t) &&
      !answered.has(t.id),
  );
};

/**
 * Waiting user turns in `thread` after the agent's last message in the thread
 * (up to optional `through` seq), or `[]` once the agent spoke since the oldest.
 */
const unlinedTurns = (
  thread: ThreadDigest,
  through?: number,
): ReadonlyArray<EventRecord> => {
  const owed = unansweredUpdates(thread).filter(
    (t) => through === undefined || t.seq <= through,
  );
  if (owed.length === 0) return [];
  const oldestSeq = owed[0]!.seq;
  const agentSpokeSince = thread.turns.some(
    (t) =>
      t.author === "agent" &&
      t.seq > oldestSeq &&
      (through === undefined || t.seq <= through),
  );
  return agentSpokeSince ? [] : owed;
};

/** Instruction the pages follower lists for one round awaiting a line (`forks.listed`). */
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

/** Scan one page for rounds that arrived after `after` (`forks.look`). */
export const lineLook = Effect.fn("forks.look")(function* (
  sessionId: string,
  pageDir: string,
  after: number | null,
): Effect.fn.Return<
  readonly [ReadonlyArray<ForkInstruction>, number],
  never,
  FileSystem.FileSystem | Path.Path | Claims | EventWriterPort | Presence
> {
  const claims = yield* Claims;
  const eventWriter = yield* EventWriterPort;
  const presence = yield* Presence;
  const canonical = yield* canonicalPath(pageDir).pipe(
    Effect.orElseSucceed(() => pageDir),
  );

  return yield* eventWriter
    .withTransaction(canonical, (txn) =>
      Effect.gen(function* () {
        if (after === null) {
          const lastSeq = txn.events[txn.events.length - 1]?.seq ?? 0;
          return [[], lastSeq] as const;
        }
        const holder = yield* claims.holder(txn.pageDir);
        if (holder === null || holder.claim.id !== sessionId) {
          return [[], after] as const;
        }
        const work = yield* presence.readWork(txn.pageDir, txn.events);
        const reports: Array<ForkInstruction> = [];
        for (const [tid, thread] of work.threads) {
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
      }),
    )
    .pipe(Effect.orElseSucceed(() => [[], after ?? 0] as const));
});

const awaitsLine = (
  txn: PageTransactionContext,
  basis: LineRoundBasis,
): Effect.Effect<boolean, never, Presence> =>
  Effect.gen(function* () {
    const presence = yield* Presence;
    const work = yield* presence
      .readWork(txn.pageDir, txn.events)
      .pipe(Effect.orElseSucceed(() => undefined));
    const thread = work?.threads.get(basis.thread);
    if (thread === undefined) return false;
    const current = unlinedTurns(thread).map((t) => t.id);
    if (current.length !== basis.inputs.length) return false;
    return current.every((id, idx) => id === basis.inputs[idx]);
  });

/** Render a delivery batch as a fenced JSON block for fork prompts (`forks.thread_json`). */
const threadJson = (data: DeliveryBatch): string =>
  jsonBlock({
    page: data.page,
    threads: data.threads,
    events: data.events.map((ev) => {
      const { answer: _a, handling: _h, ...rest } = ev;
      return rest;
    }),
  });

const runningLine = (running: ReadonlyArray<Readonly<Record<string, unknown>>>): string => {
  if (running.length === 0) {
    return "The conversation above ends where the session last sent it to the model.";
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
    `show, and whose result you can't see: ${calls}.`
  );
};

/** Build the line fork prompt (`forks.line_prompt`). */
const linePrompt = (
  threadBlock: string,
  running: ReadonlyArray<Readonly<Record<string, unknown>>>,
): string => `${LINE_OPENING}
This message comes from Leaf, not the user. The user just wrote in a thread on a Leaf page this session holds. You are a fork of the session, and Leaf asks you for the one-line progress message it posts in the thread at once, saying what the agent will do about the message.

Every tool call is denied here, so don't call tools, and reply straight away without thinking it over.

${runningLine(running)} The whole thread, as Leaf delivers it; "events" are the user's messages, oldest first:

${threadBlock}

The line stands in the thread as the agent's until the agent's answer replaces it. Write what the agent will do about the message, in a few of the user's words, as the agent would before starting ("reading the reconnect traces"; "recording your choice and making that change"). Leave the answer out of the line, even where the conversation above holds it.

Reply with this JSON alone: {"line": "<the line>"}
</leaf-line-fork>`;

/** Build the line fork (and any due summary fork) for a round (`forks.ask`). */
export const lineAsk = Effect.fn("forks.ask")(function* (
  sessionId: string,
  basis: LineRoundBasis,
  running: ReadonlyArray<Readonly<Record<string, unknown>>>,
): Effect.fn.Return<
  ReadonlyArray<ForkInstruction>,
  never,
  FileSystem.FileSystem | Path.Path | Claims | EventWriterPort | Presence | Delivery
> {
  const claims = yield* Claims;
  const eventWriter = yield* EventWriterPort;
  const presence = yield* Presence;
  const delivery = yield* Delivery;

  const snapshot = yield* eventWriter
    .withTransaction(basis.page, (txn) =>
      Effect.gen(function* () {
        const holder = yield* claims.holder(txn.pageDir);
        if (holder === null || holder.claim.id !== sessionId) return undefined;
        const awaits = yield* awaitsLine(txn, basis);
        const work = yield* presence.readWork(txn.pageDir, txn.events);
        if (work.replyOwed(basis.thread) === undefined) return undefined;
        const byId = new Map(txn.events.map((e) => [e.id, e]));
        const events = basis.inputs
          .map((id) => byId.get(id))
          .filter((e): e is EventRecord => e !== undefined);
        if (events.length === 0) return undefined;
        const data = yield* delivery.batchData(txn.pageDir, txn, events, {
          work,
          whole: true,
        });
        const summary = yield* summaryDue(txn, basis);
        return { awaits, data, summary };
      }),
    )
    .pipe(Effect.orElseSucceed(() => undefined));

  if (snapshot === undefined || (!snapshot.awaits && snapshot.summary === null)) {
    return [];
  }

  const whole = threadJson(snapshot.data);
  const named = roundId(basis);
  const beside: Array<ForkInstruction> = [];
  if (snapshot.summary !== null) {
    const prompt = yield* summaryPrompt(whole, snapshot.summary);
    beside.push(
      lightFork(`summary:${named}`, prompt, { ...snapshot.summary }),
    );
  }
  if (!snapshot.awaits) return beside;

  yield* eventWriter.appendObservation(basis.page, {
    type: "fork_asked",
    session: sessionId,
    thread: basis.thread,
    inputs: basis.inputs,
    running: running.map((call) => String(call["tool"] ?? "")),
  });

  const forked = { kind: "line", thread: basis, running };
  return [
    lightFork(`fork:${named}`, linePrompt(whole, running), forked),
    ...beside,
  ];
});

/** Route a completed line fork answer to `Thread.postLine` and record outcome (`forks.route`). */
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
  EventWriterPort | Presence | Thread
> {
  const eventWriter = yield* EventWriterPort;
  const presence = yield* Presence;
  const threadService = yield* Thread;

  let failed = options.failed ?? null;
  let parsedLine: string | undefined;
  if (options.answer !== null && options.answer !== undefined) {
    const parsed = yield* readAnswer(options.answer, LINE_ANSWER_SCHEMA).pipe(
      Effect.map((obj) => ({ ok: true as const, line: String(obj["line"]).trim() })),
      Effect.catch((err) => Effect.succeed({ ok: false as const, error: err.reason })),
    );
    if (parsed.ok) {
      parsedLine = parsed.line;
    } else {
      failed = parsed.error;
    }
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
          Effect.succeed({ outcome: "dropped", why: String(err), text }),
        ),
      );
  }

  yield* eventWriter.appendObservation(basis.page, {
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

/** Step dispatcher for line-fork reports (`forks.step`). */
export const lineStep = Effect.fn("forks.step")(function* (
  sessionId: string,
  payload: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  Readonly<Record<string, unknown>> | null,
  never,
  FileSystem.FileSystem | Path.Path | Claims | EventWriterPort | Presence | Delivery | Thread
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
